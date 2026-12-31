// @openmerit/capture: records an application's model calls for OpenMerit. Wrap a provider's client
// once per task; each call through it is sent, request and answer as the provider sent them, to the
// OpenMerit server's OTLP endpoint in the background. The server converts them to the OpenTelemetry
// GenAI conventions and removes secrets. Nothing here throws into the application or changes what the
// client returns, and the package has no dependencies, so it runs in Node, Bun, Deno and Workers.
import { anthropicEvents, openAIChunks } from "./streams.js";
const VERSION = "0.1.0";
/** Calls are sent together once this many bytes wait, or the interval passes; the server takes 8 MB in one request. */
const BATCH_BYTES = 2 * 1024 * 1024;
/** Past this, the oldest waiting calls are dropped rather than held in the application's memory. */
const QUEUE_BYTES = 32 * 1024 * 1024;
/** Sends at once, each given this long; the rest wait in the queue, where the limit above applies. */
const SENDING = 2, TIMEOUT_MS = 15_000;
/** The server takes at most 1,000 feedback items in one request. */
const FEEDBACK_BATCH = 500, FEEDBACK_BYTES = 512 * 1024;
/** flush() waits this long at most for streams the application is still reading, such as one piped into a Worker's response. */
const READING_MS = 30_000;
/** A stream the application stopped reading before it ended: what it read is kept, and the call is not a finished answer. */
const CANCELLED = "cancelled";
const env = (name) => {
    const value = globalThis.process?.env?.[name];
    return value || undefined;
};
const hex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
const nanos = (ms) => `${Math.round(ms)}000000`;
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
/** The host a client sends to, from its baseURL, so the server can name an OpenAI-compatible provider. */
function hostOf(client) {
    const base = client.baseURL;
    try {
        return typeof base === "string" ? new URL(base).hostname : null;
    }
    catch {
        return null;
    }
}
/** `target` with the methods at `paths` replaced by `wrap(...)`; every other property is the target's own. */
function intercept(target, paths, wrap) {
    return new Proxy(target, {
        get(object, key) {
            const value = Reflect.get(object, key, object);
            const matching = paths.filter(path => path[0] === key);
            // Methods are bound to the client itself: SDKs keep private fields that a proxy does not have.
            if (!matching.length)
                return typeof value === "function" ? value.bind(object) : value;
            if (matching.some(path => path.length === 1) && typeof value === "function")
                return wrap(String(key), value, object);
            return value && typeof value === "object" ? intercept(value, matching.map(path => path.slice(1)).filter(path => path.length), wrap) : value;
        },
    });
}
/**
 * `stream` with its iteration watched: each item goes to `add`, and `done` runs once when it ends, with
 * CANCELLED when the application stopped reading first. The SDKs' streams iterate through their own
 * `iterator()`, which tee() and toReadableStream() use too, so that is watched where it exists.
 */
function watch(stream, add, done, reading) {
    const own = stream.iterator;
    const key = typeof own === "function" ? "iterator" : Symbol.asyncIterator;
    const iterate = Reflect.get(stream, key);
    if (typeof iterate !== "function")
        return;
    let ended = false, read = null, stopped = () => { };
    const end = (error) => {
        if (ended)
            return;
        ended = true;
        done(error);
        if (read)
            reading.delete(read);
        stopped();
    };
    Object.defineProperty(stream, key, {
        configurable: true, writable: true,
        value() {
            const inner = iterate.call(stream);
            // Only a stream being read is waited for by flush(): one nobody reads never ends.
            if (!read && !ended) {
                read = new Promise(resolve => { stopped = resolve; });
                reading.add(read);
            }
            const iterator = {
                async next() {
                    try {
                        const step = await inner.next();
                        if (step.done)
                            end();
                        else {
                            try {
                                add(step.value);
                            }
                            catch { /* never into the application */ }
                        }
                        return step;
                    }
                    catch (error) {
                        end(error);
                        throw error;
                    }
                },
                async return(value) { end(CANCELLED); return inner.return ? inner.return(value) : { done: true, value }; },
                async throw(error) { end(error ?? CANCELLED); if (inner.throw)
                    return inner.throw(error); throw error; },
                [Symbol.asyncIterator]() { return iterator; },
            };
            return iterator;
        },
    });
}
/** Starts capturing. Without a url and key, from the options or the environment, it captures nothing and says so once. */
export function createCapture(options = {}) {
    const url = (options.url ?? env("OPENMERIT_URL"))?.replace(/\/+$/, ""), key = options.key ?? env("OPENMERIT_INGEST_KEY");
    const send = options.fetch ?? ((...args) => fetch(...args));
    const interval = options.interval ?? 1000;
    let warned = false;
    const failed = options.onError ?? ((error) => {
        if (warned)
            return;
        warned = true;
        console.warn(`@openmerit/capture: ${error instanceof Error ? error.message : String(error)} Later failures are not logged.`);
    });
    const report = (error) => { try {
        failed(error);
    }
    catch { /* an onError that throws stays here */ } };
    if (!url || !key)
        report(new Error("No OpenMerit url or ingest key: set OPENMERIT_URL and OPENMERIT_INGEST_KEY, or pass url and key. Nothing is captured."));
    const ids = new WeakMap();
    // Each call is numbered as it is queued, so flush() waits for the calls queued before it and not for later traffic.
    let queue = [], queued = 0, seq = 0, due = 0, timer = null, draining = false;
    const sending = new Map(), reading = new Set();
    const post = (path, body, first = 0) => {
        const done = (async () => {
            try {
                const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
                const response = await send(`${url}${path}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body, ...(signal ? { signal } : {}) });
                if (!response.ok)
                    report(new Error(`OpenMerit answered ${response.status} to ${path}: ${(await response.text().catch(() => "")).slice(0, 300)}`));
            }
            catch (error) {
                report(error);
            }
        })();
        sending.set(done, first);
        void done.finally(() => { sending.delete(done); pump(); });
        return done;
    };
    /** Sends waiting calls in batches, at most SENDING at once: all of them once the interval passed or on flush(), otherwise only full batches. */
    const pump = () => {
        while (queue.length && sending.size < SENDING && (draining || queued >= BATCH_BYTES)) {
            let bytes = 0, count = 0;
            while (count < queue.length && (count === 0 || bytes + queue[count].bytes <= BATCH_BYTES))
                bytes += queue[count++].bytes;
            const batch = queue.slice(0, count);
            queue = queue.slice(count);
            queued -= bytes;
            void post("/api/otlp/v1/traces", JSON.stringify({ resourceSpans: [{ resource: { attributes: [] }, scopeSpans: [{ scope: { name: "@openmerit/capture", version: VERSION }, spans: batch.map(item => item.span) }] }] }), batch[0].seq);
        }
        if (!queue.length)
            draining = false;
    };
    const drain = () => { if (timer) {
        clearTimeout(timer);
        timer = null;
    } draining = true; pump(); };
    const enqueue = (call, response, error) => {
        if (!url || !key)
            return;
        try {
            // The request was copied as text when the call started, so a later change to the application's objects is not recorded.
            let request = JSON.parse(call.request), answer = response;
            if (options.mask)
                ({ request, response: answer } = options.mask({ request, response: response === null || response === undefined ? response : JSON.parse(JSON.stringify(response)) }));
            const attributes = { "openmerit.capture.api": call.api, "openmerit.task": call.task, "openmerit.raw.request": JSON.stringify(request) };
            if (answer !== null && answer !== undefined)
                attributes["openmerit.raw.response"] = JSON.stringify(answer);
            if (call.host)
                attributes["server.address"] = call.host;
            if (error !== undefined)
                attributes["error.type"] = errorType(error);
            const model = record(request)?.model;
            const span = {
                traceId: call.traceId, spanId: call.spanId, name: `chat ${typeof model === "string" ? model : ""}`.trim(), kind: 3,
                startTimeUnixNano: nanos(call.start), endTimeUnixNano: nanos(Date.now()),
                attributes: Object.entries(attributes).map(([name, value]) => ({ key: name, value: { stringValue: String(value) } })),
                ...(error !== undefined ? { status: { code: 2, message: error instanceof Error ? error.message.slice(0, 500) : String(error) } } : {}),
            };
            const bytes = JSON.stringify(span).length;
            queue.push({ span, bytes, seq: ++seq });
            queued += bytes;
            while (queued > QUEUE_BYTES && queue.length > 1)
                queued -= queue.shift().bytes;
            pump();
            // A timer set during a Worker's request may never fire once the request ends: one past its time is replaced.
            if (timer && Date.now() > due + interval) {
                clearTimeout(timer);
                timer = null;
            }
            if (!timer && queue.length) {
                due = Date.now() + interval;
                timer = setTimeout(drain, interval);
                // In Node, a waiting send does not keep a finished script running; flush() sends it.
                timer.unref?.();
            }
        }
        catch (failure) {
            report(failure);
        }
    };
    /** Watches what a captured method returned, without changing it or reading it earlier than the application would. */
    const observe = (call, result, helper, streamed, chunks) => {
        if (!result || typeof result !== "object")
            return;
        const answered = (value) => {
            if (value && typeof value === "object")
                ids.set(value, call.spanId);
            if (!streamed || !value || typeof value !== "object")
                return enqueue(call, value);
            const answer = chunks();
            // A stream left after its answer finished, before trailing chunks such as usage, is a finished answer.
            watch(value, item => answer.add(item), error => enqueue(call, answer.result(), error === CANCELLED && answer.finished() ? undefined : error), reading);
        };
        const failedCall = (error) => enqueue(call, null, error);
        // A stream helper, such as messages.stream(), returns its stream at once and resolves its final answer at the end.
        if (helper) {
            ids.set(result, call.spanId);
            const final = result.finalChatCompletion ?? result.finalMessage, on = result.on;
            if (typeof final !== "function")
                return;
            // Asking for the final answer early would mark the helper's errors as handled, hiding them from the application, which
            // the SDKs otherwise raise as unhandled rejections. After "end", which follows errors and aborts too, it only reads the outcome.
            const outcome = () => final.call(result).then(value => enqueue(call, value), failedCall).catch(report);
            if (typeof on === "function")
                on.call(result, "end", outcome);
            else
                outcome();
            return;
        }
        // The SDKs' promises read the response when something first asks for the parsed result, through parse(); asResponse()
        // reads the raw response instead. Watching parse() leaves asResponse() working, and runs before the application's own handler.
        const parse = result.parse;
        if (typeof parse === "function") {
            let watched = false;
            Object.defineProperty(result, "parse", {
                configurable: true, writable: true,
                value(...args) {
                    const parsed = parse.apply(this, args);
                    if (!watched && parsed && typeof parsed.then === "function") {
                        watched = true;
                        parsed.then(answered, failedCall).catch(report);
                    }
                    return parsed;
                },
            });
        }
        else if (typeof result.then === "function")
            result.then(answered, failedCall).catch(report);
    };
    /** A provider method that takes the request as its first argument, captured; what it returns is the application's, unchanged. */
    const captured = (api, task, host, chunks, rewrap) => (name, original, self) => {
        // withOptions() returns a new client, which is captured too.
        if (name === "withOptions")
            return (...args) => { const client = original.apply(self, args); return client && typeof client === "object" ? rewrap(client) : client; };
        return (...args) => {
            let call = null;
            try {
                call = { api, host, task, traceId: hex(16), spanId: hex(8), start: Date.now(), request: JSON.stringify(args[0] ?? null) };
            }
            catch (error) {
                report(error);
            }
            let result;
            try {
                result = original.apply(self, args);
            }
            catch (error) {
                if (call)
                    enqueue(call, null, error);
                throw error;
            }
            if (call) {
                try {
                    observe(call, result, name === "stream", record(args[0])?.stream === true, chunks);
                }
                catch (error) {
                    report(error);
                }
            }
            return result;
        };
    };
    const capture = {
        wrapOpenAI(client, options) {
            return intercept(client, [["chat", "completions", "create"], ["chat", "completions", "parse"], ["chat", "completions", "stream"], ["withOptions"]], captured("openai.chat.completions", options.task, hostOf(client), openAIChunks, next => capture.wrapOpenAI(next, options)));
        },
        wrapAnthropic(client, options) {
            return intercept(client, [["messages", "create"], ["messages", "stream"], ["withOptions"]], captured("anthropic.messages", options.task, null, anthropicEvents, next => capture.wrapAnthropic(next, options)));
        },
        callId: result => ids.get(result),
        async feedback(feedback) {
            if (!url || !key)
                return;
            const items = Array.isArray(feedback) ? feedback : [feedback];
            let batch = [], bytes = 0;
            for (const item of items) {
                const size = JSON.stringify(item).length * 3;
                if (batch.length && (batch.length >= FEEDBACK_BATCH || bytes + size > FEEDBACK_BYTES)) {
                    await post("/api/feedback", JSON.stringify(batch));
                    batch = [];
                    bytes = 0;
                }
                batch.push(item);
                bytes += size;
            }
            if (batch.length)
                await post("/api/feedback", JSON.stringify(batch));
        },
        async flush() {
            // Streams still being read, such as one piped into a Worker's response, end first, for READING_MS at most.
            if (reading.size) {
                let timeout;
                await Promise.race([Promise.all([...reading]), new Promise(resolve => { timeout = setTimeout(resolve, READING_MS); })]);
                clearTimeout(timeout);
            }
            // A stream helper's final answer resolves just after its stream ends: let it, so a call just read is sent.
            await new Promise(resolve => setTimeout(resolve, 0));
            const last = seq;
            drain();
            // Calls queued later, by traffic that goes on, are not waited for.
            while (queue.some(item => item.seq <= last) || [...sending.values()].some(first => first <= last)) {
                if (sending.size)
                    await Promise.race(sending.keys());
                else
                    drain();
            }
        },
    };
    return capture;
}
/** The conventions' error.type: the provider's status, such as "429", "cancelled" for a stream read only in part, or the error's name. */
function errorType(error) {
    if (error === CANCELLED)
        return CANCELLED;
    const status = record(error)?.status;
    if (typeof status === "number")
        return String(status);
    return error instanceof Error && error.name && error.name !== "Error" ? error.name : "_OTHER";
}

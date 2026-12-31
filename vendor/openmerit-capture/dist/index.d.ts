export interface CaptureOptions {
    /** The OpenMerit server, such as http://localhost:7330. Default: the OPENMERIT_URL environment variable. */
    url?: string;
    /** The project's ingest key, from `openmerit ingest-key`. Default: the OPENMERIT_INGEST_KEY environment variable. */
    key?: string;
    /** Changes a call before it is sent, such as to remove personal data. It gets copies: changing them changes nothing in the application. */
    mask?: (call: {
        request: unknown;
        response: unknown;
    }) => {
        request: unknown;
        response: unknown;
    };
    /** How long calls wait to be sent together, in milliseconds. Default: 1000. */
    interval?: number;
    /** Told when sending fails; by default the first failure is logged with console.warn. */
    onError?: (error: unknown) => void;
    /** The fetch to send with. Default: the global fetch. */
    fetch?: typeof fetch;
}
export interface WrapOptions {
    /** The task the calls belong to, as OpenMerit's inventory names it: `agent/task`, such as "support/triage". */
    task: string;
}
export interface FeedbackInput {
    /** The call it is about, from `callId(result)`. */
    callId: string;
    /** explicit: thumbs, a rating or a comment from a user. implicit: an edit, a regeneration, a retry or an acceptance. */
    kind: "explicit" | "implicit";
    /** Such as "thumbs", "rating", "edited", "regenerated", "retried" or "accepted". */
    name: string;
    value?: boolean | number | string;
    comment?: string;
    /** For an edit: the text the answer was changed to. */
    editedText?: string;
    /** Who gave it, such as the application's user ID. */
    by?: string;
    /** Sending feedback again with the same id replaces the first. */
    id?: string;
}
export interface Capture {
    /** An OpenAI client, or one of an OpenAI-compatible provider, whose chat.completions calls are captured as `task`'s. */
    wrapOpenAI<T extends object>(client: T, options: WrapOptions): T;
    /** An Anthropic client whose messages calls are captured as `task`'s. */
    wrapAnthropic<T extends object>(client: T, options: WrapOptions): T;
    /** The ID OpenMerit gives the call that returned `result` (a response, a stream, or a stream helper), for feedback on it. */
    callId(result: object): string | undefined;
    /** Sends feedback on calls. It never rejects: a failure goes to onError. */
    feedback(feedback: FeedbackInput | FeedbackInput[]): Promise<void>;
    /** Sends every call captured so far; await it before a serverless function or script ends. */
    flush(): Promise<void>;
}
/** Starts capturing. Without a url and key, from the options or the environment, it captures nothing and says so once. */
export declare function createCapture(options?: CaptureOptions): Capture;

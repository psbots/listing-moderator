type Json = Record<string, unknown>;
/** An OpenAI chat completion from its chunks: content, refusals and tool calls joined, finish reasons, and the usage the last chunk carries with stream_options.include_usage. */
export declare function openAIChunks(): {
    add(chunk: unknown): void;
    result: () => {
        choices: Json[];
    };
    /** Whether the answer ended, as the provider says: an application may stop reading before the chunks after it. */
    finished: () => boolean;
};
/** An Anthropic message from its stream events: text, thinking and tool input joined, the stop reason, and usage from message_start and message_delta. */
export declare function anthropicEvents(): {
    add(event: unknown): void;
    result: () => {
        content: Json[];
    };
    finished: () => boolean;
};
export {};

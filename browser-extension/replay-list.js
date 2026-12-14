function replayListEntries(data) {
    if (!Array.isArray(data)) throw new Error("티츄비 리플레이 목록을 읽을 수 없습니다.");
    const entries = new Map();
    for (const replay of data) {
        const id = String(replay.id);
        if (!/^[1-9][0-9]{0,19}$/.test(id) || !replay.completed || replay.type !== "TICHU") continue;
        const ended = /^\d+$/.test(String(replay.endedAt)) ? Number(replay.endedAt) : Date.parse(replay.endedAt);
        entries.set(id, {id, finished_at: Number.isFinite(ended) ? ended : null});
    }
    return [...entries.values()];
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    let result;
    window.addEventListener("tichu-manager:replay-response", event => {
        try {
            if (event.detail.error) throw new Error(event.detail.error);
            result = {entries: replayListEntries(event.detail.data)};
        } catch (error) {
            result = {error: error.message};
        }
    });
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
        if (message.type !== "read-replay-list" || sender.id !== chrome.runtime.id) return;
        if (!result) window.dispatchEvent(new Event("tichu-manager:request-replay-response"));
        reply(result ?? null);
    });
}

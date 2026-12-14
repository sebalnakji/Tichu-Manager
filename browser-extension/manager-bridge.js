(() => {
    if (location.pathname !== "/settings") return;

    const commands = new Map([
        ["read-replay", "import-tichube-replay"],
        ["list-replays", "list-tichube-replays"],
        ["get-replay-auto", "get-replay-auto"],
        ["set-replay-auto", "set-replay-auto"]
    ]);

    window.addEventListener("message", async event => {
        if (event.source !== window || event.origin !== location.origin || typeof event.data?.type !== "string" ||
            !document.querySelector("[data-tichube-import]") ||
            document.getElementById("admin-settings-section")?.classList.contains("hidden")) return;
        if (!event.data.type.startsWith("tichu-manager:")) return;
        const type = commands.get(event.data.type.slice("tichu-manager:".length));
        if (!type) return;

        const {requestId, id, enabled} = event.data;
        window.postMessage({type: "tichu-manager:extension-ready", requestId}, location.origin);
        let result;
        try {
            result = await chrome.runtime.sendMessage({type, id, enabled});
        } catch {
            result = {error: "브라우저 확장과 연결하지 못했습니다. 설정 화면을 새로고침해 주세요."};
        }
        window.postMessage({type: "tichu-manager:replay-result", requestId, result}, location.origin);
    });

    chrome.runtime.onMessage.addListener((message, sender, reply) => {
        if (message.type !== "save-auto-replay" || sender.id !== chrome.runtime.id ||
            new URLSearchParams(location.search).get("autoReplay") !== "1") return;
        const requestId = crypto.randomUUID();

        function finish(result) {
            clearTimeout(timer);
            window.removeEventListener("message", receive);
            reply(result);
        }
        function receive(event) {
            if (event.source === window && event.origin === location.origin &&
                event.data?.type === "tichu-manager:auto-save-result" && event.data.requestId === requestId) {
                finish(event.data.result);
            }
        }
        const timer = setTimeout(() => finish({error: "매니저가 자동 저장에 응답하지 않았습니다."}), 10_000);
        window.addEventListener("message", receive);
        window.postMessage({type: "tichu-manager:auto-save", requestId, replay: message.replay}, location.origin);
        return true;
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && (changes.tichubeAutoResult || changes.tichubeAutoOrigin)) {
            window.postMessage({type: "tichu-manager:auto-status-changed"}, location.origin);
        }
    });
})();

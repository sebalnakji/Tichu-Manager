(() => {
    if (location.pathname !== "/settings") return;

    window.addEventListener("message", async event => {
        if (event.source !== window || event.origin !== location.origin ||
            event.data?.type !== "tichu-manager:read-replay" ||
            !document.querySelector("[data-tichube-import]") ||
            document.getElementById("admin-settings-section")?.classList.contains("hidden")) return;

        const {requestId, id} = event.data;
        window.postMessage({type: "tichu-manager:extension-ready", requestId}, location.origin);
        let result;
        try {
            result = await chrome.runtime.sendMessage({type: "import-tichube-replay", id});
        } catch {
            result = {error: "브라우저 확장과 연결하지 못했습니다. 설정 화면을 새로고침해 주세요."};
        }
        window.postMessage({type: "tichu-manager:replay-result", requestId, result}, location.origin);
    });
})();

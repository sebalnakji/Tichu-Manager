(() => {
    const replayPath = /^\/replay\/game\/tichu\/([1-9][0-9]{0,19})\/?$/.exec(location.pathname);
    const listPage = /^\/replay\/?$/.test(location.pathname);
    if (!replayPath && !listPage) return;

    const responsePath = listPage ? "/api/replay" : "/api/replay/" + replayPath[1];
    let captured;

    function isReplayResponse(input) {
        const url = new URL(input, location.href);
        return url.origin === location.origin && url.pathname === responsePath &&
            (!listPage || url.searchParams.has("userId"));
    }

    function publish() {
        if (captured) {
            window.dispatchEvent(new CustomEvent("tichu-manager:replay-response", {detail: captured}));
        }
    }

    function capture(status, body) {
        if (status !== 200) {
            captured = {error: "티츄비에서 이 리플레이를 열 수 없습니다. 로그인과 리플레이 조회 가능 여부를 확인해 주세요."};
        } else {
            try {
                captured = {data: typeof body === "string" ? JSON.parse(body) : body};
            } catch {
                captured = {error: "티츄비의 리플레이 응답을 읽을 수 없습니다."};
            }
        }
        publish();
    }

    // 정상적인 목록 또는 경기 페이지가 이미 받은 응답만 사용한다.
    // 요청 헤더나 로그인 정보에 접근하지 않고, 별도 티츄비 API 요청을 보내지 않는다.
    window.addEventListener("tichu-manager:request-replay-response", publish);

    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...args) {
        if (String(method).toUpperCase() === "GET" && isReplayResponse(url)) {
            this.addEventListener("load", () => capture(this.status, this.response), {once: true});
        }
        return open.call(this, method, url, ...args);
    };

    const fetchRequest = window.fetch;
    window.fetch = async function (input, options) {
        const response = await fetchRequest.call(this, input, options);
        const method = options?.method ?? input?.method ?? "GET";
        if (String(method).toUpperCase() === "GET" && isReplayResponse(response.url)) {
            response.clone().json().then(body => capture(response.status, body)).catch(() => capture(response.status, null));
        }
        return response;
    };
})();

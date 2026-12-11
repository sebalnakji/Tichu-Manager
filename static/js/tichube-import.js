(() => {
    const panel = document.querySelector("[data-tichube-import]");
    if (!panel) return;

    const urlInput = document.getElementById("tichube-replay-url");
    const importForm = document.getElementById("tichube-import-form");
    const importButton = document.getElementById("tichube-import-button");
    const importStatus = document.getElementById("tichube-import-status");
    const mappingForm = document.getElementById("tichube-mapping-form");
    const playerSelect = document.getElementById("tichube-player");
    const accountInput = document.getElementById("tichube-account");
    const mappingButton = document.getElementById("tichube-mapping-button");
    const mappingStatus = document.getElementById("tichube-mapping-status");
    const linkedList = document.getElementById("tichube-links");
    const linkedEmpty = document.getElementById("tichube-links-empty");
    const playersById = new Map();
    let pending;

    async function managerRequest(path, method = "GET", data) {
        const response = await fetch("/api/admin/tichube" + path, {
            method,
            headers: {"Authorization": AuthManager.getAdminCode(), "Content-Type": "application/json"},
            body: data === undefined ? undefined : JSON.stringify(data)
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) {
            if (body?.detail?.players) {
                const players = body.detail.players.map(player => player.name + " (" + player.account_id + ")");
                throw new Error(body.detail.message + " " + players.join(", "));
            }
            throw new Error(typeof body?.detail === "string" ? body.detail : "가져오기 요청을 처리할 수 없습니다.");
        }
        return body;
    }

    function showSelectedAccount() {
        accountInput.value = playersById.get(playerSelect.value)?.account ?? "";
        mappingButton.disabled = !playerSelect.value;
        mappingStatus.textContent = "";
    }

    function renderLinks() {
        const rows = [];
        for (const player of playersById.values()) {
            if (!player.account) continue;

            const row = document.createElement("li");
            row.className = "s-user-row flex items-center justify-between gap-3 rounded-xl px-3 py-2.5";

            const labels = document.createElement("div");
            labels.className = "min-w-0";
            const name = document.createElement("p");
            name.className = "text-sm font-bold s-text-primary break-words";
            name.textContent = player.name;
            const account = document.createElement("p");
            account.className = "text-sm s-text-secondary break-all";
            account.textContent = player.account;
            labels.append(name, account);

            const edit = document.createElement("button");
            edit.type = "button";
            edit.className = "s-card-sub shrink-0 rounded-lg px-3 py-2 text-sm font-bold s-text-primary";
            edit.textContent = "수정";
            edit.setAttribute("aria-label", player.name + " 연결 수정");
            edit.addEventListener("click", () => {
                if (playerSelect.disabled) return;
                playerSelect.value = String(player.id);
                showSelectedAccount();
                accountInput.focus();
                accountInput.select();
            });

            row.append(labels, edit);
            rows.push(row);
        }
        linkedList.replaceChildren(...rows);
        linkedEmpty.hidden = rows.length > 0;
    }

    async function loadPlayers() {
        try {
            const players = await managerRequest("/players");
            playerSelect.replaceChildren(new Option("선수 선택", ""));
            for (const player of players) {
                playersById.set(String(player.id), player);
                playerSelect.append(new Option(player.name, player.id));
            }
            renderLinks();
            mappingStatus.textContent = players.length ? "" : "매니저에 선수를 먼저 등록해 주세요.";
        } catch (error) {
            mappingStatus.textContent = error.message;
        }
    }

    panel.addEventListener("toggle", () => {
        if (panel.open && !playersById.size) loadPlayers();
    });

    playerSelect.addEventListener("change", showSelectedAccount);

    mappingForm.addEventListener("submit", async event => {
        event.preventDefault();
        const playerId = playerSelect.value;
        if (!playerId || mappingButton.disabled) return;
        mappingButton.disabled = true;
        playerSelect.disabled = true;
        accountInput.readOnly = true;
        try {
            const saved = await managerRequest("/players/" + playerId, "PUT", {account: accountInput.value.trim() || null});
            playersById.get(playerId).account = saved.account;
            accountInput.value = saved.account ?? "";
            renderLinks();
            mappingStatus.textContent = saved.account ? "계정 연결을 저장했습니다." : "계정 연결을 해제했습니다.";
        } catch (error) {
            mappingStatus.textContent = error.message;
        } finally {
            playerSelect.disabled = false;
            accountInput.readOnly = false;
            mappingButton.disabled = !playerSelect.value;
        }
    });

    function getReplayId(value) {
        const url = new URL(value.trim());
        const match = /^\/replay\/game\/tichu\/([1-9][0-9]{0,19})\/?$/.exec(url.pathname);
        if (url.origin !== "https://tichu.be" || url.username || url.password || !match) {
            throw new Error("티츄비 일반 팀전 리플레이 링크를 입력해 주세요.");
        }
        return match[1];
    }

    function readReplay(id) {
        return new Promise((resolve, reject) => {
            const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
            function finish(error, data) {
                clearTimeout(extensionTimer);
                clearTimeout(replayTimer);
                window.removeEventListener("message", receive);
                if (error) reject(new Error(error));
                else resolve(data);
            }
            function receive(event) {
                if (event.source !== window || event.origin !== location.origin ||
                    event.data?.requestId !== requestId) return;
                if (event.data.type === "tichu-manager:extension-ready") {
                    clearTimeout(extensionTimer);
                } else if (event.data.type === "tichu-manager:replay-result") {
                    const result = event.data.result;
                    if (result?.replay?.replay_id === id) finish(null, result.replay);
                    else finish(result?.error || "리플레이 정보를 확인할 수 없습니다.");
                }
            }
            const extensionTimer = setTimeout(() => finish("티츄 매니저 가져오기 확장을 설치하고 설정 화면을 새로고침해 주세요."), 1800);
            const replayTimer = setTimeout(() => finish("리플레이를 읽는 시간이 초과되었습니다. 다시 시도해 주세요."), 30_000);
            window.addEventListener("message", receive);
            window.postMessage({type: "tichu-manager:read-replay", requestId, id}, location.origin);
        });
    }

    function showSaved({saved, match_id: matchId}) {
        importStatus.textContent = saved ? "경기 기록을 저장했습니다. " : "이미 가져온 리플레이입니다. ";
        if (matchId !== null) {
            const link = document.createElement("a");
            link.className = "underline";
            link.href = "/history/" + matchId;
            link.textContent = "경기 기록 보기";
            importStatus.append(link);
        }
    }

    importForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (importButton.disabled) return;
        importButton.disabled = true;
        try {
            let id;
            try {
                id = getReplayId(urlInput.value);
            } catch {
                throw new Error("티츄비 일반 팀전 리플레이 링크를 입력해 주세요.");
            }
            importStatus.textContent = "리플레이를 확인하고 있습니다.";
            const existing = await managerRequest("/replays/" + id);
            if (existing) {
                showSaved(existing);
                return;
            }
            if (pending?.replay_id !== id) pending = await readReplay(id);
            const result = await managerRequest("/replays", "POST", pending);
            pending = undefined;
            showSaved(result);
        } catch (error) {
            importStatus.textContent = error.message;
        } finally {
            importButton.disabled = false;
        }
    });

    urlInput.addEventListener("paste", () => {
        setTimeout(() => {
            try {
                getReplayId(urlInput.value);
                importForm.requestSubmit();
            } catch {
                // 입력이 끝나면 가져오기 버튼으로 제출할 수 있다.
            }
        }, 0);
    });
})();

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
    const batchButton = document.getElementById("tichube-batch-button");
    const batchResult = document.getElementById("tichube-batch-result");
    const batchStatus = document.getElementById("tichube-batch-status");
    const batchDetails = document.getElementById("tichube-batch-details");
    const batchErrors = document.getElementById("tichube-batch-errors");
    const batchAction = document.getElementById("tichube-batch-action");
    const autoToggle = document.getElementById("tichube-auto-save");
    const autoStatus = document.getElementById("tichube-auto-status");
    const backgroundSave = new URLSearchParams(location.search).get("autoReplay") === "1";
    const playersById = new Map();
    let pending;
    let batchRun;

    async function managerRequest(path, method = "GET", data, signal) {
        const response = await fetch("/api/admin/tichube" + path, {
            method,
            headers: {"Authorization": AuthManager.getAdminCode(), "Content-Type": "application/json"},
            body: data === undefined ? undefined : JSON.stringify(data),
            signal
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) {
            let message = typeof body?.detail === "string" ? body.detail : "가져오기 요청을 처리할 수 없습니다.";
            if (body?.detail?.players) {
                const players = body.detail.players.map(player => player.name + " (" + player.account_id + ")");
                message = "등록되지 않은 티츄비 아이디입니다. " + players.join(", ") + " · 선수 연결 후 다시 시도해 주세요.";
            }
            const error = new Error(message);
            error.status = response.status;
            error.unmatched = Boolean(body?.detail?.players);
            throw error;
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
        if (!panel.open) return;
        if (!playersById.size) loadPlayers();
        loadAutoSetting();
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

    function extensionRequest(command, data = {}, signal) {
        return new Promise((resolve, reject) => {
            signal?.throwIfAborted();
            const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
            function finish(error, data) {
                clearTimeout(extensionTimer);
                clearTimeout(replayTimer);
                window.removeEventListener("message", receive);
                signal?.removeEventListener("abort", stop);
                if (error) reject(new Error(error));
                else resolve(data);
            }
            function stop() {
                finish("일괄 가져오기를 멈췄습니다.");
            }
            function receive(event) {
                if (event.source !== window || event.origin !== location.origin ||
                    event.data?.requestId !== requestId) return;
                if (event.data.type === "tichu-manager:extension-ready") {
                    clearTimeout(extensionTimer);
                } else if (event.data.type === "tichu-manager:replay-result") {
                    const result = event.data.result;
                    if (result && !result.error) finish(null, result);
                    else finish(result?.error || "리플레이 정보를 확인할 수 없습니다.");
                }
            }
            const extensionTimer = setTimeout(() => finish("티츄 매니저 확장을 최신 버전으로 설치하거나 다시 로드한 뒤 설정 화면을 새로고침해 주세요."), 1800);
            const replayTimer = setTimeout(() => finish("리플레이를 읽는 시간이 초과되었습니다. 다시 시도해 주세요."), 30_000);
            window.addEventListener("message", receive);
            signal?.addEventListener("abort", stop, {once: true});
            window.postMessage({type: "tichu-manager:" + command, requestId, ...data}, location.origin);
        });
    }

    async function readReplay(id, signal) {
        const {replay} = await extensionRequest("read-replay", {id}, signal);
        if (replay?.replay_id !== id) throw new Error("요청한 리플레이를 확인할 수 없습니다.");
        return replay;
    }

    function alreadyHandled(record) {
        return record && (record.has_replay || record.match_id === null);
    }

    function showSaved({saved, match_id: matchId, replay_saved: replaySaved}) {
        importStatus.textContent = replaySaved
            ? "기존 경기에 재생 데이터를 저장했습니다. "
            : saved ? "경기 기록을 저장했습니다. " : "이미 가져온 리플레이입니다. ";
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
            if (alreadyHandled(existing)) {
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

    function clearBatchDetails() {
        batchDetails.open = false;
        batchDetails.hidden = true;
        batchErrors.replaceChildren();
    }

    batchAction.addEventListener("click", () => {
        clearBatchDetails();
        if (batchRun) {
            batchAction.disabled = true;
            batchStatus.textContent = "일괄 가져오기를 멈추는 중입니다.";
            batchRun.abort();
            return;
        }
        batchResult.hidden = true;
        batchStatus.textContent = "";
        batchButton.focus();
    });

    batchButton.addEventListener("click", async () => {
        if (importButton.disabled || batchButton.disabled) return;
        batchRun = new AbortController();
        const {signal} = batchRun;
        batchButton.disabled = true;
        importButton.disabled = true;
        clearBatchDetails();
        batchAction.textContent = "멈추기";
        batchResult.hidden = false;
        batchStatus.textContent = "티츄비 리플레이 목록을 읽고 있습니다.";
        try {
            const {entries} = await extensionRequest("list-replays", {}, signal);
            if (!entries?.length) {
                batchStatus.textContent = "가져올 수 있는 완료 팀전 리플레이가 없습니다.";
                return;
            }
            const counts = {saved: 0, archived: 0, duplicate: 0, unmatched: 0, failed: 0};
            for (const [index, entry] of entries.entries()) {
                signal.throwIfAborted();
                batchStatus.textContent = (index + 1) + " / " + entries.length + "판 확인 중";
                try {
                    const existing = await managerRequest("/replays/" + entry.id, "GET", undefined, signal);
                    let outcome = existing;
                    if (!alreadyHandled(existing)) {
                        const replay = await readReplay(entry.id, signal);
                        signal.throwIfAborted();
                        // 이미 보낸 저장 요청의 결과는 확인한 뒤 중단한다.
                        outcome = await managerRequest("/replays", "POST", replay);
                    }
                    if (outcome.saved) counts.saved++;
                    else if (outcome.replay_saved) counts.archived++;
                    else counts.duplicate++;
                } catch (error) {
                    if (signal.aborted || error.status === 401 || error.status === 403) throw error;
                    counts[error.unmatched ? "unmatched" : "failed"]++;
                    const line = document.createElement("li");
                    line.textContent = "리플레이 " + entry.id + " · " + error.message;
                    batchErrors.append(line);
                    batchDetails.hidden = false;
                }
            }
            signal.throwIfAborted();
            batchStatus.textContent = "저장 " + counts.saved + "판 · 재생 추가 " + counts.archived +
                "판 · 기존 " + counts.duplicate + "판 · 연결 누락 " + counts.unmatched + "판 · 실패 " + counts.failed + "판";
        } catch (error) {
            batchStatus.textContent = signal.aborted
                ? "일괄 가져오기를 멈췄습니다. 저장된 경기는 유지됩니다."
                : error.message;
        } finally {
            batchRun = undefined;
            batchAction.textContent = "완료";
            batchAction.disabled = false;
            batchButton.disabled = false;
            importButton.disabled = false;
        }
    });

    function showAutoSetting(result) {
        autoToggle.checked = result.enabled;
        autoToggle.disabled = false;
        const last = result.last_result;
        if (last?.error) autoStatus.textContent = last.error;
        else if (last?.saved || last?.replay_saved) autoStatus.textContent = "최근 리플레이 " + last.id + " 저장 완료";
        else if (last?.match_id) autoStatus.textContent = "최근 리플레이 " + last.id + "은 이미 저장돼 있습니다.";
        else autoStatus.textContent = result.enabled ? "이 브라우저에서 경기 종료 후 자동으로 저장합니다." : "";
    }

    async function loadAutoSetting() {
        try {
            showAutoSetting(await extensionRequest("get-replay-auto"));
        } catch (error) {
            autoStatus.textContent = error.message;
            autoToggle.disabled = true;
        }
    }

    autoToggle.addEventListener("change", async () => {
        autoToggle.disabled = true;
        try {
            showAutoSetting(await extensionRequest("set-replay-auto", {enabled: autoToggle.checked}));
        } catch (error) {
            autoToggle.checked = !autoToggle.checked;
            autoToggle.disabled = false;
            autoStatus.textContent = error.message;
        }
    });

    window.addEventListener("message", async event => {
        if (event.source !== window || event.origin !== location.origin) return;
        if (event.data?.type === "tichu-manager:auto-status-changed" && panel.open && !backgroundSave) {
            loadAutoSetting();
        }
        if (event.data?.type !== "tichu-manager:auto-save" || !backgroundSave) return;
        const {replay, requestId} = event.data;
        let result;
        try {
            if (!AuthManager.isAuthenticated() || !AuthManager.getAdminCode()) {
                throw new Error("자동 저장을 사용하려면 같은 브라우저에서 매니저에 관리자로 로그인해 주세요.");
            }
            result = await managerRequest("/replays", "POST", replay);
        } catch (error) {
            result = {error: error.message};
        }
        window.postMessage({type: "tichu-manager:auto-save-result", requestId, result}, location.origin);
    });
})();

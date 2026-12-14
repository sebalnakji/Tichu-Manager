(() => {
    let reportedRoom = null;
    function observeGame() {
        const room = /^\/tichu\/([1-9][0-9]{0,19})\/?$/.exec(location.pathname)?.[1];
        const game = room && document.querySelector("tc-tichu");
        const ended = game && Array.from(game.querySelectorAll("span")).some(
            element => !element.childElementCount && element.textContent.trim() === "게임종료"
        );
        if (!ended) {
            reportedRoom = null;
        } else if (room !== reportedRoom) {
            reportedRoom = room;
            const result = /1팀\s*:\s*(-?\d+)\s*vs\s*2팀\s*:\s*(-?\d+)/.exec(game.textContent);
            const score = result ? [Number(result[1]), Number(result[2])] : null;
            chrome.runtime.sendMessage({type: "tichube-game-ended", score}).catch(() => {});
        }
    }

    new MutationObserver(observeGame).observe(document.body, {childList: true, subtree: true, characterData: true});
    observeGame();
})();

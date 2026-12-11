function isManager(sender) {
    if (!sender.url || sender.frameId !== 0) return false;
    const url = new URL(sender.url);
    return url.pathname === "/settings" && (
        url.origin === "https://agreed-sandie-sebalnakji-c5f65f99.koyeb.app" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
    );
}

async function readReplay(id) {
    const tab = await chrome.tabs.create({url: "https://tichu.be/replay/game/tichu/" + id, active: false});
    try {
        const deadline = Date.now() + 25_000;
        while (Date.now() < deadline) {
            const response = await chrome.tabs.sendMessage(tab.id, {type: "read-replay"}).catch(() => null);
            if (response) return response;
            await new Promise(resolve => setTimeout(resolve, 300));
        }
        return {error: "티츄비 리플레이 응답을 받지 못했습니다. 같은 브라우저에서 티츄비에 로그인하고 그 리플레이가 열리는지 확인해 주세요."};
    } finally {
        await chrome.tabs.remove(tab.id).catch(() => {});
    }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (!isManager(sender) || message.type !== "import-tichube-replay" ||
        typeof message.id !== "string" || !/^[1-9][0-9]{0,19}$/.test(message.id)) return;
    readReplay(message.id).then(reply).catch(() => reply({error: "티츄비 리플레이 탭을 열 수 없습니다."}));
    return true;
});

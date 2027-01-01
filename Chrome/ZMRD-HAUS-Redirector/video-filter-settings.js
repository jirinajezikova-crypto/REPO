'use strict';

const filterId = 'hide-tiktok-videos';
const googleVideoOrigins = chrome.runtime.getManifest().optional_host_permissions.filter(pattern =>
    pattern.startsWith('https://www.google.'));
const filterControl = document.getElementById('hide-tiktok');
const filterStatus = document.getElementById('video-filter-status');

async function activeGoogleTab() {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    try {
        const url = new URL(tab.url);
        if (Number.isInteger(tab.id) && url.protocol === 'https:' && !url.port &&
            ['www.google.com','www.google.cz','www.google.sk'].includes(url.hostname) &&
            url.pathname === '/search') return tab.id;
    } catch {}
    return null;
}

async function applyFilterToCurrentTab(enabled) {
    const tabId = await activeGoogleTab();
    if (tabId === null) return false;
    if (!enabled) {
        const stopped = await chrome.tabs.sendMessage(tabId,{type:'tiktokFilterStop'}).catch(() => null);
        await chrome.scripting.removeCSS({target:{tabId},files:['video-filter.css']}).catch(() => {});
        return Boolean(stopped?.ok);
    }
    const running = await chrome.tabs.sendMessage(tabId,{type:'tiktokFilterPing'}).catch(() => null);
    if (running?.ok) return true;
    await chrome.scripting.insertCSS({target:{tabId},files:['video-filter.css']});
    await chrome.scripting.executeScript({target:{tabId},files:['video-filter.js']});
    return true;
}

async function updateFilterControl() {
    const [script] = await chrome.scripting.getRegisteredContentScripts({ids: [filterId]});
    filterControl.checked = Boolean(script);
}

filterControl.addEventListener('change', async () => {
    filterControl.disabled = true;
    try {
        if (filterControl.checked) {
            // The permission prompt must run directly in this user gesture.
            const granted = await chrome.permissions.request({origins: googleVideoOrigins});
            if (!granted) {
                filterControl.checked = false;
                filterStatus.textContent = 'Přístup ke Google vyhledávání nebyl povolen.';
                return;
            }
            await chrome.scripting.registerContentScripts([{
                id: filterId,
                matches: googleVideoOrigins,
                js: ['video-filter.js'],
                css: ['video-filter.css'],
                runAt: 'document_idle'
            }]);
        } else {
            await chrome.scripting.unregisterContentScripts({ids: [filterId]});
        }
        try {
            const applied = await applyFilterToCurrentTab(filterControl.checked);
            filterStatus.textContent = applied ? 'Nastavení se použilo na otevřené výsledky.' :
                'Otevřené výsledky Google obnov klávesou F5.';
        } catch {
            filterStatus.textContent = 'Otevřené výsledky Google obnov klávesou F5.';
        }
    } catch (error) {
        await updateFilterControl().catch(console.error);
        filterStatus.textContent = error.message;
    } finally {
        filterControl.disabled = false;
    }
});

updateFilterControl().then(async () => {
    if (filterControl.checked) {
        try { await applyFilterToCurrentTab(true); }
        catch { filterStatus.textContent = 'Otevřené výsledky Google obnov klávesou F5.'; }
    }
    filterControl.disabled = false;
})
    .catch(error => { filterStatus.textContent = error.message; });

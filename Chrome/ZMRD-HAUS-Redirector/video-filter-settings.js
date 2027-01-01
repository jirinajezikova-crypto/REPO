'use strict';

const filterId = 'hide-tiktok-videos';
const googleVideoOrigins = chrome.runtime.getManifest().optional_host_permissions.filter(pattern =>
    pattern.startsWith('https://www.google.'));
const filterControl = document.getElementById('hide-tiktok');
const filterStatus = document.getElementById('video-filter-status');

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
        filterStatus.textContent = 'Otevřené výsledky Google obnov klávesou F5.';
    } catch (error) {
        await updateFilterControl().catch(console.error);
        filterStatus.textContent = error.message;
    } finally {
        filterControl.disabled = false;
    }
});

updateFilterControl().then(() => { filterControl.disabled = false; })
    .catch(error => { filterStatus.textContent = error.message; });

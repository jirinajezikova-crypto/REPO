'use strict';

(() => {
    const checkbox = document.getElementById('keep-google-results');
    const note = document.getElementById('google-connect-note');
    const id = 'keep-google-results';
    async function load() {
        const prefs = await chrome.storage.local.get({keepGoogleResults:false});
        checkbox.checked = prefs.keepGoogleResults === true;
    }
    checkbox.addEventListener('change', async () => {
        checkbox.disabled = true;
        try {
            if (checkbox.checked) {
                if (!await chrome.permissions.request({origins:googleVideoOrigins})) {
                    await load();
                    note.textContent = 'Přístup ke Google vyhledávání nebyl povolen.';
                    return;
                }
                const [script] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
                if (!script) await chrome.scripting.registerContentScripts([{
                    id,matches:googleVideoOrigins,js:['common.js','device.js','google-connect.js'],runAt:'document_start'
                }]);
                await chrome.storage.local.set({keepGoogleResults:true});
                note.textContent = 'Otevřené výsledky Google jednou obnov klávesou F5.';
            } else {
                await chrome.storage.local.set({keepGoogleResults:false});
                const [script] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
                if (script) await chrome.scripting.unregisterContentScripts({ids:[id]});
                note.textContent = '';
            }
        } catch (error) {
            await load().catch(() => {});
            note.textContent = error.message;
        } finally {
            checkbox.disabled = false;
        }
    });
    load().then(() => { checkbox.disabled = false; }).catch(error => { note.textContent = error.message; });
})();

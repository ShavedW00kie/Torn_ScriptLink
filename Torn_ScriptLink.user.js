// ==UserScript==
// @name         Torn ScriptLink
// @namespace    https://github.com/ShavedW00kie/
// @version      1.0.7
// @description  Manage Torn script lists, packages and device status with optional Google Sheets sync and W00kie Command Deck settings.
// @author       ShavedW00kie (Torn: ThaWookie [2954173] )
// @license      BSD-3-Clause
// @match        https://www.torn.com/*
// @match        https://torn.com/*
// @run-at       document-end
// @noframes
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @grant        GM.setClipboard
// @connect      script.google.com
// @connect      script.googleusercontent.com
// ==/UserScript==

/*
BSD 3-Clause License

Copyright (c) 2026 ShavedW00kie

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/


(function (GM_info) {
    "use strict";
    if (window.top !== window.self || !/^https:\/\/(?:www\.)?torn\.com$/.test(location.origin)) return;
    if (document.getElementById("torn-scriptlink") || document.querySelector('body > [data-wdc-client="link"]')) return;
    /* Sources: W00kie Command Deck 1.0.0 | DeckClient 1.0.0 protocol 1 | Torn ScriptLink 1.0.6
       Userscript Debugger 1.0.5 | Donation UI Module 1.4 (Deck inline tip)
       Torn API Master Codex 1.0.1 | Torn API Usage Guide 1.0.1 | OpenAPI 6.24.1
       Apps Script bridge 1.0.4 protocol 1 | all dependencies embedded locally */

/* Torn ScriptLink client validation, import, export and merge logic. BSD-3-Clause. */
function createScriptLinkCore() {
    "use strict";
    const categories = Object.freeze(["Mercantile", "Aggressive", "Crime", "Entertainment", "Management", "Training & Progression", "Travel", "Quality of Life", "Utilities & Development", "Uncategorized"]);
    const platforms = Object.freeze(["Unknown", "Both", "Desktop", "TornPDA"]);
    const statuses = Object.freeze(["Unknown", "Installed", "Disabled", "Missing", "Incompatible"]);
    const maxScripts = 300;
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    function decode(value) {
        let s = String(value || "");
        for (let i = 0; i < 3; i++) {
            try { const next = decodeURIComponent(s); if (next === s) break; s = next; } catch (_) { break; }
        }
        return s;
    }
    function scrub(value, limit = 500, secrets = []) {
        // Keep enough lookahead for a credential crossing a display limit.
        let s = decode(typeof value === "string" ? value.slice(0, 24000) : "");
        for (const secret of secrets) if (typeof secret === "string" && secret.length >= 8) s = s.split(secret).join("[REDACTED]");
        s = s.replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/(?:slk_[a-f0-9]{64}|gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/gi, "[REDACTED]")
            .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, "[REDACTED]")
            .replace(/\b(?:api[_ -]?key|customApiKey|access[_ -]?token|refresh[_ -]?token|write[_ -]?token|token|secret|password|authorization|cookie)\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "[REDACTED]")
            .replace(/\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[REDACTED]")
            .replace(/(^|[^A-Za-z0-9])[A-Za-z0-9]{16}(?![A-Za-z0-9])/g, "$1[REDACTED]");
        return s.trim().slice(0, limit);
    }
    function publicUrl(value, secrets = []) {
        if (typeof value !== "string" || value.length > 2000) return "";
        const m = value.trim().match(/^https:\/\/([A-Za-z0-9.-]+)(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/i);
        if (!m) return "";
        const host = m[1].toLowerCase();
        if (!["github.com", "raw.githubusercontent.com", "gist.github.com", "gist.githubusercontent.com", "greasyfork.org", "update.greasyfork.org", "openuserjs.org", "gitlab.com", "www.torn.com", "torn.com"].includes(host)) return "";
        const path = m[2] || "/";
        const decoded = decode(path);
        if (/\s/.test(path) || /[\u0000-\u001f\u007f\\<>"'`]/.test(decoded) || scrub(decoded, 2000, secrets) !== decoded || /(?:^|\/)(?:api|oauth|tokens?)(?:\/|$)/i.test(decoded)) return "";
        let query = "";
        if (["www.torn.com", "torn.com"].includes(host)) {
            if (path !== "/forums.php") return "";
            const params = Object.create(null);
            for (const pair of (m[3] || "").split("&")) { const [key, val] = pair.split("="); params[key] = val; }
            if (!/^\d{1,12}$/.test(params.t || "")) return "";
            query = "?p=threads&t=" + params.t;
        }
        const url = "https://" + host + path + query;
        return url.length <= 800 ? url : "";
    }
    function sourceCanonical(url) {
        const g = url.match(/^https:\/\/(?:update\.)?greasyfork\.org\/(?:[a-z-]+\/)?scripts\/(\d+)/i);
        return g ? "https://greasyfork.org/scripts/" + g[1] : url;
    }
    function stableId(value) {
        // Deterministic identity only. These hashes are never used for authentication.
        const seeds = [2166136261, 2246822519, 3266489917, 668265263];
        return "sl-" + seeds.map(seed => {
            let hash = seed;
            for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
            return (hash >>> 0).toString(16).padStart(8, "0");
        }).join("");
    }
    function record(raw, secrets = []) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid script record.");
        const r = {
            id: "", name: scrub(raw.name, 120, secrets), namespace: scrub(raw.namespace, 200, secrets),
            sourceUrl: sourceCanonical(publicUrl(raw.sourceUrl, secrets)), downloadUrl: publicUrl(raw.downloadUrl, secrets),
            version: scrub(raw.version, 40, secrets), category: categories.includes(raw.category) ? raw.category : "Uncategorized",
            tags: scrub(raw.tags, 180, secrets), compatibility: platforms.includes(raw.compatibility) ? raw.compatibility : "Unknown",
            notes: scrub(raw.notes, 600, secrets)
        };
        if (!r.name) throw new Error("Every script needs a name.");
        const identity = r.namespace ? r.namespace + "\n" + r.name : r.sourceUrl || r.downloadUrl || r.name;
        if (raw.id != null && typeof raw.id !== "string") throw Error("Invalid script identity.");
        r.id = /^sl-[a-f0-9]{32}$/.test(raw.id || "") ? raw.id : stableId(identity);
        return r;
    }
    function records(raw, secrets = []) {
        if (!Array.isArray(raw) || raw.length > maxScripts) throw new Error("A list must contain at most 300 scripts.");
        const seen = new Set();
        return raw.map(value => {
            const r = record(value, secrets);
            if (seen.has(r.id)) throw new Error("Duplicate script identity. Review the imported list.");
            seen.add(r.id); return r;
        }).sort((a, b) => a.id.localeCompare(b.id));
    }
    function deviceStates(raw, secrets = []) {
        if (!Array.isArray(raw) || raw.length > maxScripts) throw new Error("Invalid device status list.");
        const seen = new Set();
        return raw.map(r => {
            if (!r || typeof r.id !== "string" || !/^sl-[a-f0-9]{32}$/.test(r.id || "") || seen.has(r.id)) throw new Error("Invalid device status identity.");
            seen.add(r.id);
            return { id: r.id, status: statuses.includes(r.status) ? r.status : "Unknown", version: scrub(r.version, 40, secrets), checkedAt: typeof r.checkedAt === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(r.checkedAt || "") ? r.checkedAt.slice(0, 30) : "" };
        }).sort((a, b) => a.id.localeCompare(b.id));
    }
    function meta(source) {
        const prefix = String(source || "").slice(0, 100000);
        const start = /\/\/\s*==UserScript==/.exec(prefix);
        if (!start) return null;
        const text = prefix.slice(start.index + start[0].length);
        const end = /\/\/\s*==\/UserScript==/.exec(text);
        if (!end) return null;
        const result = Object.create(null);
        for (const line of text.slice(0,end.index).split(/\r?\n/)) {
            const m = line.match(/^\s*\/\/\s*@([\w:-]+)\s+(.+?)\s*$/);
            if (m) (result[m[1]] || (result[m[1]] = [])).push(m[2]);
        }
        return result;
    }
    function tornMatch(value) {
        return typeof value === "string" && /^(?:https?|\*):\/\/(?:\*\.|www\.)?torn\.com(?:\/|$)/i.test(value.trim());
    }
    function fromSource(source, hints = {}) {
        const m = meta(source);
        if (!m) return null;
        const get = key => (m[key] || [""])[0];
        const matches = [...(m.match || []), ...(m.include || []), ...(Array.isArray(hints.matches) ? hints.matches : []), ...(Array.isArray(hints.urls) ? hints.urls : [])];
        if (!matches.some(tornMatch)) return null;
        const secrets = [hints.customApiKey].filter(Boolean);
        return record({ name: get("name") || hints.name, namespace: get("namespace"), version: get("version") || hints.version,
            sourceUrl: get("homepageURL") || get("homepage") || get("website") || get("source") || get("downloadURL") || hints.url,
            downloadUrl: get("downloadURL") || hints.url || get("updateURL"), category: "Uncategorized" }, secrets);
    }
    function importText(text, filename = "") {
        if (typeof text !== "string" || text.length > 20 * 1024 * 1024) throw new Error("File is too large (20 MB maximum).");
        const trimmed = text.trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            const data = JSON.parse(trimmed);
            if (data && data.format === "torn-scriptlink" && data.schemaVersion === 1 && data.scope === "torn") {
                return { records: records(data.scripts), skipped: 0, kind: "ScriptLink", hasCode: false };
            }
            if (!Array.isArray(data) || data.length > maxScripts) throw new Error("Supported JSON: ScriptLink manifest or TornPDA script export.");
            const found = []; let skipped = 0;
            for (const item of data) {
                const r = item && typeof item.source === "string" ? fromSource(item.source, item) : null;
                if (r) found.push(r); else skipped++;
            }
            return { records: dedupe(found), skipped, kind: "TornPDA", hasCode: true };
        }
        const r = fromSource(text);
        return { records: r ? [r] : [], skipped: r ? 0 : 1, kind: "Userscript", hasCode: true };
    }
    function identityEqual(a, b) {
        return a.id === b.id || !!(a.namespace && a.namespace === b.namespace && a.name === b.name) || !!(a.sourceUrl && a.sourceUrl === b.sourceUrl && a.name === b.name);
    }
    function dedupe(list) {
        const result = [];
        for (const r of list) {
            if (result.some(x => identityEqual(x, r))) continue;
            if (result.length >= maxScripts) throw Error("A list must contain at most 300 scripts.");
            result.push(r);
        }
        return records(result);
    }
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    function merge(base, local, remote) {
        const b = new Map(base.map(r => [r.id, r])), l = new Map(local.map(r => [r.id, r])), r = new Map(remote.map(v => [v.id, v]));
        const merged = [], conflicts = [];
        for (const id of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
            const bv = b.get(id), lv = l.get(id), rv = r.get(id);
            let value;
            if (equal(lv, bv)) value = rv;
            else if (equal(rv, bv) || equal(lv, rv)) value = lv;
            else { conflicts.push({id, base: bv || null, local: lv || null, remote: rv || null}); value = lv; }
            if (value) merged.push(value);
        }
        return { merged: merged.sort((x, y) => x.id.localeCompare(y.id)), conflicts };
    }
    function manifest(list, secrets = [], packageName = "My Torn scripts") {
        return { format: "torn-scriptlink", schemaVersion: 1, scope: "torn", packageName: scrub(packageName, 100, secrets), exportedAt: new Date().toISOString(), scripts: records(list, secrets) };
    }
    return Object.freeze({ categories, platforms, statuses, maxScripts, own, scrub, publicUrl, sourceCanonical, stableId, record, records, deviceStates, meta, tornMatch, fromSource, importText, identityEqual, dedupe, equal, merge, manifest });
}

/* W00kie Command Deck client 1.0.0 | BSD-3-Clause | ShavedW00kie
 * An owner offers its existing settings element on the current route.
 * Events have no payload. No settings, authentication or network operations via events. */
function createDeckClient(id, debug, provide, after, describe) {
    "use strict";
    if(!/^[a-z][a-z0-9-]{0,23}$/.test(id))throw TypeError('Invalid Deck client ID');
    const doc = document, marker = doc.createElement("span");
    const findHub = () => doc.getElementById("wdc-host");
    marker.hidden = true;
    marker.dataset.wdcClient = id;
    marker.dataset.wdcProtocol = "1";
    let node, origin, restore, host, claimed = false, ownDebug, opened = false, busy = false;
    const send = name => marker.dispatchEvent(new Event("wdc:" + name, {bubbles:true}));
    function release() {
        if (!node) return;
        const old = node;
        node = null;
        try {
            delete old.dataset.wdcPanel;
            if (origin?.parentNode?.isConnected) origin.replaceWith(old);
            else if (!old.isConnected || old.closest("#wdc-host")) doc.body.append(old);
            origin?.remove();
            restore?.();
        } finally {
            origin = restore = null;
            ownDebug?.remove();
            ownDebug = null;
            delete marker.dataset.wdcMounted;
            opened = false;
        }
    }
    function attach() {
        if (busy) return;
        const hub = findHub();
        const slot = hub?.querySelector('[data-wdc-slot="' + id + '"]');
        const valid = hub?.dataset.wdcHub === "1" && hub.parentNode === doc.body && marker.isConnected &&
            marker.dataset.wdcProtocol==='1' && !!hub.querySelector('[data-wdc-owner-tools]');
        if (!valid || !slot || node && !slot.contains(node)) release();
        if (claimed !== valid || host !== hub) {
            host = hub; claimed = !!valid;
            marker.toggleAttribute('data-wdc-joined', claimed);
            after?.(claimed);
        }
        if (!valid || !slot || node) return;
        busy = true;
        try {
            const item = provide();
            if (!item || !item.panel || item.panel.ownerDocument !== doc || item.panel.contains(hub)) return;
            node = item.panel;
            restore = item.restore;
            if (node.parentNode) {
                origin = doc.createComment('Settings return point');
                node.before(origin);
            }
            node.dataset.wdcPanel = id;
            slot.append(node);
            item.show?.();
            const bar = hub.querySelector('[data-wdc-owner-tools]');
            if (bar) {
                ownDebug = deckDebugControls(debug);
                bar.append(ownDebug);
            }
            marker.dataset.wdcMounted = '1';
            opened = true;
        } catch (_) {
            release();
            debug.log({event:'Settings mount failed'},'WARN');
        } finally { busy = false; }
    }
    function publish() {
        if (!doc.body) return;
        if (!marker.isConnected) doc.body.append(marker);
        if (describe) {
            let state;
            try { state = describe(); } catch (_) {}
            if (['session','configured','missing','partial','ready','paused','external'].includes(state) && marker.dataset.wdcAccess !== state)
                marker.dataset.wdcAccess = state;
        }
        attach();
        send("ready");
    }
    function select() {
        if (busy || !findHub() || !marker.isConnected) return false;
        send('select');
        return !!node && opened && node.isConnected;
    }
    function close() { if (!node || busy) return false; send('close'); return !node; }
    const observer = new MutationObserver(records=>{
        if (!marker.isConnected || host !== findHub() || (node && !node.isConnected)) publish();
    });
    function start(){
        if (!doc.body) return;
        if (doc.querySelector('[data-wdc-client="'+id+'"]')) return;
        marker.addEventListener('wdc:layout', attach);
        marker.addEventListener('wdc:query', publish);
        observer.observe(doc.body,{childList:true});
        publish();
    }
    function destroy(){
        doc.removeEventListener('DOMContentLoaded',start);
        observer.disconnect();
        release();
        marker.removeEventListener('wdc:layout',attach);
        marker.removeEventListener('wdc:query',publish);
        marker.remove();
        doc.dispatchEvent(new Event('wdc:removed'));
    }
    if(doc.body) start(); else doc.addEventListener('DOMContentLoaded',start,{once:true});
    return {select,close,refresh:publish,destroy,get active(){return claimed},get mounted(){return !!node}};
}
function deckDebugControls(debug) {
    const group=document.createElement('span');
    group.className='wdc-diag';
    function action(label,call){
        const b=document.createElement('button');
        b.type='button';
        b.textContent=label;
        b.addEventListener('click',function(event){
            if(event.isTrusted) call.call(this);
        });
        group.append(b);
        return b;
    }
    action('View logs',()=>debug.toggleView());
    action('📋 Copy Logs to Clipboard',function(){ void debug.copy(this); });
    return group;
}
function deckPanel(panel, extra) {
    if(!panel) return null;
    const before = [panel.hidden,panel.getAttribute("aria-hidden"),panel.classList.contains('open'),panel.open];
    return {panel,show(){
        panel.hidden=false;
        panel.removeAttribute("aria-hidden");
        if(panel.tagName==='DETAILS')panel.open=true;
        panel.classList.add('open');
        extra?.(true);
    },restore(){
        panel.hidden=before[0];
        if(before[1]!==null)panel.setAttribute('aria-hidden',before[1]);
        if(panel.tagName==='DETAILS')panel.open=before[3];
        panel.classList.toggle('open',before[2]);
        extra?.(false);
    }};
}

// Donation UI Module 1.4, inline in-game option. Real-money control omitted pending permission.
function deckSupport(owner) {
    const tornUserId='2954173';
const tipLink =
    document.createElement("a");

tipLink.href =
    "https://www.torn.com/item.php";

tipLink.target =
    "_blank";

tipLink.rel =
    "noopener noreferrer";

tipLink.className =
    "tw-support-btn tw-torn-tip";

tipLink.title =
    `Opens Items - search "Xanax", ` +
    `tap Send, enter ThaWookie ` +
    `[${tornUserId}]`;

tipLink.setAttribute(
    "aria-label",
    `Send a Xanax tip to ThaWookie ` +
    `[${tornUserId}]`
);

tipLink.textContent =
    "💊 Send a Xanax Tip";
    tipLink.classList.add('wd-tip');
    tipLink.dataset.wdSupport=owner;
    tipLink.style.cssText='display:inline-flex;align-items:center;min-height:36px;color:#a4f1f2;background:#12303a;border:1px solid #366675;border-radius:7px;padding:5px 10px;font:600 13px system-ui;text-decoration:none';
    return tipLink;
}

    const Core = createScriptLinkCore();
    const APP_VERSION = "1.0.7";
    const MyDebug = initializeModularDebugger(GM_info.script.name);
    const CACHE_KEY = "torn-scriptlink:data:v1", CONFIG_KEY = "torn-scriptlink:connection:v1";
    const nativeStorage = typeof PDA_storage !== "undefined" && PDA_storage &&
        (typeof PDA_storage.get === "function" || typeof PDA_storage.getMany === "function") &&
        (typeof PDA_storage.set === "function" || typeof PDA_storage.setMany === "function") ? PDA_storage : null;
    const isPDA = !!nativeStorage || typeof PDA_httpPost === "function" || typeof PDA_httpGet === "function" ||
        /pda/i.test(GM_info.scriptHandler || "") || (typeof window !== "undefined" && !!window.flutter_inappwebview);
    const gmRead = typeof GM_getValue === "function" ? (k, d) => Promise.resolve(GM_getValue(k, d)) : typeof GM !== "undefined" && typeof GM.getValue === "function" ? (k, d) => GM.getValue(k, d) : null;
    const gmWrite = typeof GM_setValue === "function" ? (k, v) => Promise.resolve(GM_setValue(k, v)) : typeof GM !== "undefined" && typeof GM.setValue === "function" ? (k, v) => GM.setValue(k, v) : null;
    const useGM = !!(!nativeStorage && gmRead && gmWrite);
    const privateStore = useGM && !isPDA && /^(Tampermonkey|Violentmonkey|Greasemonkey)$/i.test(GM_info.scriptHandler || "");
    const storageName = nativeStorage ? "TornPDA native" : useGM ? "Script manager" : "Browser";
    const emptyConfig = () => ({endpoint: "", credential: "", auto: true});
    const storedConfig = value => ({...value, credential: privateStore ? value.credential : ""});
    const credentialValid = value => typeof value === "string" && /^slk_[a-f0-9]{64}$/.test(value);
    const localAdapter = {
        async get(key, fallback) {
            try {
                let value;
                if (nativeStorage) value = typeof nativeStorage.get === "function"
                    ? await nativeStorage.get(key, fallback) : (await nativeStorage.getMany([key]))[key] ?? fallback;
                else if (useGM) value = await gmRead(key, fallback);
                else {
                    const s = localStorage.getItem(key);
                    value = s === null ? fallback : JSON.parse(s);
                }
                if (value == null || value === false) throw Error();
                return value;
            } catch (_) { throw Error("Could not read saved data. Check storage access and keep your backup."); }
        },
        async set(key, value) {
            try {
                let result;
                if (nativeStorage) result = typeof nativeStorage.set === "function" ?
                    await nativeStorage.set(key, value) : await nativeStorage.setMany({[key]:value});
                else if (useGM) result = await gmWrite(key, value);
                else localStorage.setItem(key, JSON.stringify(value));
                if (result === false) throw Error();
            } catch (error) {
                throw Error(error?.code === "QuotaExceeded" || error?.name === "QuotaExceededError" ?
                    "Storage is full. Free space or raise the storage quota before saving." :
                    "Could not save. Check storage access and try again.");
            }
        }
    };
    async function initialValues() {
        if (typeof nativeStorage?.getMany === "function") {
            let values;
            try { values = await nativeStorage.getMany([CONFIG_KEY,CACHE_KEY]); } catch (_) {}
            if (!values || !Core.own(values, CACHE_KEY) || !Core.own(values, CONFIG_KEY)) throw Error("Native storage could not be read.");
            return [values[CONFIG_KEY] ?? {}, values[CACHE_KEY] ?? blank()];
        }
        return Promise.all([localAdapter.get(CONFIG_KEY, {}), localAdapter.get(CACHE_KEY, blank())]);
    }
    const blank = () => ({format: 1, scripts: [], baseScripts: [], states: [], baseStates: [], revision: 0, catalog: [], devices: [], conflicts: [], bound: "", lastSync: "", deviceId: ""});
    let data = blank(), config = emptyConfig(), root, panel, listArea, settingsArea, messageArea, nav, stats, searchInput, statusSelect;
    let wd = null, localTip, settingsStatus, accessBadge, secretInput, settingsButton, urlInput, autoInput, listCount, clearFilters;
    let storageReady = false, storageFailure = false, connectionChanged = false, disposed = false, abortRequest;
    let pendingReload = false, syncDue = false, visibleLimit = 24, settingsHome, launch, frame = 0;
    let profileEpoch = 0;
    const dataListeners = [];
    let view = "All", search = "", packageFilter = "", statusFilter = "All statuses", showSettings = false, busy = false, syncTimer, retryAt = 0, failures = 0, pendingImport = [];
    let localQueue = Promise.resolve(), actionIdle = Promise.resolve();
    const lockLocal = task => {
        const run = () => navigator.locks && navigator.locks.request ? navigator.locks.request("torn-scriptlink-v1", task) : task();
        const job = localQueue.then(run); localQueue = job.catch(() => {}); return job;
    };
    function normalizeCache(raw) {
        if (!raw || raw.format !== 1 || !Array.isArray(raw.scripts) || !Array.isArray(raw.baseScripts) ||
            !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
            (raw.bound && typeof raw.bound !== "string") || (raw.revision && !raw.bound) ||
            (raw.conflicts != null && (!Array.isArray(raw.conflicts) || raw.conflicts.length > 600)))
            throw Error("Saved list is unreadable. Keep your backup and check the active profile.");
        const conflicts = (raw.conflicts || []).map(c => {
            if (!c || !["device","script","empty"].includes(c.kind)) throw Error("Saved conflicts need review.");
            if (c.kind === "empty") return {id:"empty",kind:"empty"};
            const clean = v => v == null ? null : c.kind === "device" ? Core.deviceStates([v])[0] : Core.record(v);
            const row = {kind:c.kind, id:c.id, base:clean(c.base), local:clean(c.local), remote:clean(c.remote)};
            if ((!row.local && !row.remote) || [row.local,row.remote,row.base].some(v => v && v.id !== c.id)) throw Error("Saved conflicts need review.");
            return row;
        });
        return {...blank(), scripts: Core.records(raw.scripts), baseScripts: Core.records(raw.baseScripts), states: Core.deviceStates(raw.states ?? []), baseStates: Core.deviceStates(raw.baseStates ?? []),
            revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0, catalog: cleanCatalog(raw.catalog || []), devices: cleanDevices(raw.devices || []),
            conflicts, bound: typeof raw.bound === "string" ? raw.bound : "", lastSync: Core.scrub(raw.lastSync, 40), deviceId: typeof raw.deviceId === "string" ? raw.deviceId : ""};
    }
    function cleanCatalog(raw) {
        if (!Array.isArray(raw) || raw.length > 300) throw new Error("Invalid faction catalog.");
        return raw.map(r => ({...Core.record(r, [config.credential]), supported: r.supported === true, packages: Core.scrub(r.packages, 180, [config.credential]), reviewedAt: Core.scrub(r.reviewedAt, 60)}));
    }
    function cleanDevices(raw) {
        if (!Array.isArray(raw) || raw.length > 10 || raw.some(d=>!d || typeof d.id !== "string" || !Array.isArray(d.states))) throw new Error("Invalid device list.");
        return raw.map(d => ({id: String(d.id || "").slice(0, 80), label: Core.scrub(d.label, 80), platform: Core.platforms.includes(d.platform) ? d.platform : "Unknown", states: Core.deviceStates(d.states || [])}));
    }
    async function persist() { await localAdapter.set(CACHE_KEY, data); }
    async function reload() {
        const missing = {missing:true};
        const value = await localAdapter.get(CACHE_KEY, missing);
        if (value?.missing === true && (data.bound || data.scripts.length || data.baseScripts.length))
            throw Error("Your saved cache is missing. Back up this list before reloading.");
        const next = normalizeCache(value?.missing === true ? blank() : value);
        if (data.bound && data.bound !== next.bound) {
            profileEpoch++;
            staleConnection();
            throw Error("The active profile changed. Reload ScriptLink.");
        }
        data = next;
    }
    async function change(mutator, resolving = false) {
        if (storageFailure || connectionChanged) throw Error("Reload this profile before editing.");
        const epoch = profileEpoch;
        await lockLocal(async () => {
            await reload();
            if (epoch !== profileEpoch) throw Error("The profile changed. Reopen ScriptLink.");
            if (connectionChanged) throw Error("Connection changed. Reload before editing.");
            if (data.conflicts.length && !resolving) {renderList();throw Error("Choose which version to keep before editing the list.");}
            const prior = data;
            // Only these arrays are edited locally. Reuse immutable catalog,
            // device and baseline rows, especially on lower-memory WebViews.
            data = {...prior,scripts:prior.scripts.map(s=>({...s})),states:prior.states.map(s=>({...s})),conflicts:prior.conflicts.slice()};
            try {
                mutator();
                data.scripts = Core.records(data.scripts, [config.credential]);
                const ids = new Set(data.scripts.map(r => r.id));
                data.states = Core.deviceStates(data.states.filter(r => ids.has(r.id)), [config.credential]);
                await persist();
            } catch (error) { data = prior; renderList(); throw error; }
        });
        renderList(); scheduleSync();
    }
    function updateAccess() {
        if (accessBadge) {
            accessBadge.textContent = connectionChanged ? "Reload needed" : config.credential ? (privateStore ? "Configured" : "Session only") : "Disconnected";
            accessBadge.classList.toggle("sl-warn", !config.credential || connectionChanged);
        }
        wd?.refresh();
    }
    function notify(text, error = false) {
        const safe = Core.scrub(text, 1000, [config.credential]);
        for (const n of [messageArea,settingsStatus]) if (n) {
            n.textContent = safe;
            n.classList.toggle("sl-error", error);
        }
        if (wd?.mounted) {
            const s = document.querySelector("#wdc-host .wdc-status");
            if (s) {
                s.textContent = error ? "Check ScriptLink settings" : "ScriptLink";
                s.classList.toggle("wdc-warn",error);
            }
        }
    }
    async function action(fn) {
        if (busy || disposed) return;
        let release;
        actionIdle = new Promise(resolve => {release = resolve;});
        busy = true;
        try { setBusy(); await fn(); }
        catch (e) {
            notify(e?.message || "Action failed.", true);
            MyDebug.log({event:"Action failed", operation:fn === sync ? "sync" : "control"}, "ERROR");
        } finally {
            busy = false; release(); setBusy();
            if (pendingReload) queueReload();
            if (syncDue) { syncDue = false; scheduleSync(); }
        }
    }
    async function importSelectedFiles(files) {
        // A picker can return after a background sync starts. Retain its File objects
        // until that action finishes instead of silently dropping the selection.
        while (busy) await actionIdle;
        await action(() => importFiles(files));
    }
    function setBusy() {
        if (!panel) return;
        panel.setAttribute("aria-busy", String(busy));
        const lock = scope => scope.querySelectorAll("button,input,select,textarea").forEach(node => {
            if (!node.classList.contains("sl-close") && node.disabled !== busy) node.disabled = busy;
        });
        lock(panel);
        if (settingsArea && settingsArea.parentNode !== settingsHome) lock(settingsArea);
        if (secretInput) secretInput.disabled = busy;
        if (settingsArea) settingsArea.setAttribute("aria-busy", String(busy));
    }
    function endpoint(value) {
        if (typeof value !== "string" || value.length > 512) throw Error("Invalid deployment URL.");
        const m = value.trim().match(/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/);
        if (!m) throw new Error("Use the deployed Google Apps Script URL ending in /exec, without query parameters.");
        return m[0];
    }
    function randomId() {
        if (!globalThis.crypto || !crypto.getRandomValues) throw new Error("This browser needs secure random-number support.");
        const bytes = new Uint8Array(16); crypto.getRandomValues(bytes); return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    }
    function request(payload, target = config) {
        const url = endpoint(target.endpoint);
        if (!credentialValid(target.credential)) throw Error("Check your device credential.");
        const body = JSON.stringify({...payload, protocol:1, credential:target.credential});
        if (body.length > 700000) throw Error("The list exceeds the bridge request limit. Shorten notes and retry.");
        return new Promise((resolve,reject) => {
            let done = false, redirects = 0, active;
            const finish = (error, result) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                abortRequest = null;
                if (error) reject(error); else resolve(result);
            };
            const failure = () => finish(Error("Cannot reach Sheets. Your local list is retained."));
            const cancel = () => {
                if (done) return;
                finish(Error("Sync interrupted. Your local list is retained. Sync again to check the server."));
                try { active?.abort?.(); } catch (_) {}
            };
            // Transport deadline only. Never used for element discovery.
            const timer = setTimeout(cancel, 35000);
            abortRequest = cancel;
            const echo = /^https:\/\/script\.googleusercontent\.com\/macros\/echo\?[^\s#\\]+$/;
            function onload(response) {
                if (done) return;
                const status = Number(response?.status);
                if ([301,302,303].includes(status)) {
                    const headers = response.responseHeaders;
                    const to = typeof headers === "string" ? headers.match(/^location:[ \t]*([^\r\n]+)$/im)?.[1]?.trim() :
                        headers?.location ?? headers?.Location;
                    if (!echo.test(to || "") || ++redirects > 2 || to.includes(target.credential))
                        return finish(Error("Unexpected sync redirect. Check the web app deployment."));
                    return send("GET",to);
                }
                const finalURL = response?.finalUrl || response?.finalURL;
                if (finalURL && finalURL !== url && !echo.test(finalURL)) return finish(Error("Unexpected sync redirect. Check deployment access."));
                if (!Number.isInteger(status) || status < 200 || status >= 300) return finish(Error("Sync HTTP request failed. Check the deployment and network."));
                try {
                    if (typeof response.responseText !== "string" || response.responseText.length > 2000000) throw Error();
                    const parsed = JSON.parse(response.responseText);
                    if (!parsed || typeof parsed.ok !== "boolean") throw Error();
                    finish(null,parsed);
                } catch (_) { finish(Error("Expected ScriptLink JSON. Check the deployment and both Google domains.")); }
            }
            function send(method,destination) {
                const post = method === "POST", headers = post ? {"Content-Type":"text/plain;charset=utf-8"} : {};
                try {
                    if (post && typeof PDA_httpPost === "function") {
                        Promise.resolve(PDA_httpPost(destination, headers, body)).then(onload).catch(failure);
                    } else if (!post && typeof PDA_httpGet === "function") {
                        Promise.resolve(PDA_httpGet(destination, headers)).then(onload).catch(failure);
                    } else {
                        const gm = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest :
                            typeof GM !== "undefined" && typeof GM.xmlHttpRequest === "function" ? GM.xmlHttpRequest.bind(GM) : null;
                        if (gm) {
                            let delivered = false;
                            const once = response => {
                                if (delivered || done) return;
                                delivered = true; onload(response);
                            };
                            const result = gm({method, url:destination, headers, ...(post ? {data:body} : {}),
                                anonymous:true, timeout:30000, onload:once, onerror:failure, onabort:failure, ontimeout:failure});
                            if (!delivered) active = result;
                            // Some managers return a promise and also call onload. Never send the redirect twice.
                            if (typeof result?.then === "function") result.then(r=>{if (r) once(r);},failure).catch(failure);
                            else result?.catch?.(failure);
                        } else {
                            active = typeof AbortController === "function" ? new AbortController() : null;
                            fetch(destination,{method,headers,...(post ? {body} : {}),credentials:"omit",referrerPolicy:"no-referrer",
                                redirect:"follow",signal:active?.signal}).then(async r => onload({status:r.status, finalUrl:r.url,
                                responseText:await r.text()})).catch(failure);
                        }
                    }
                } catch (_) { failure(); }
            }
            send("POST",url);
        });
    }
    function responseData(remote, target = config) {
        if (remote.protocol !== 1 || typeof remote.memberId !== "string" || !/^\d{1,10}$/.test(remote.memberId) ||
            !remote.device || typeof remote.device.id !== "string" || !/^d-[a-f0-9-]{36}$/.test(remote.device.id) ||
            !Number.isSafeInteger(remote.revision) || remote.revision < 0) throw Error("Invalid sync response.");
        const bound = target.endpoint + "|" + remote.memberId;
        if (data.bound && data.bound !== bound) throw Error("This connection belongs to another profile. Back up your list and use Start separate profile first.");
        if (data.bound && remote.revision < data.revision) throw Error("Sheets returned an older revision. Your saved list is unchanged. Check the workbook before retrying.");
        if (!Array.isArray(remote.scripts) || remote.scripts.some(r=>typeof r?.id !== "string" || !/^sl-[a-f0-9]{32}$/.test(r.id)))
            throw Error("Sheets returned invalid script IDs. Your local list is unchanged.");
        const devices = cleanDevices(remote.devices), current = devices.find(d => d.id === remote.device.id);
        const scripts = Core.records(remote.scripts, [target.credential]), states = current ? current.states : [];
        const ids = new Set(scripts.map(s=>s.id));
        if (devices.some(d=>d.states.some(state=>!ids.has(state.id)))) throw Error("Sheets returned inconsistent device data.");
        if (data.bound && remote.revision === data.revision && (!Core.equal(scripts,data.baseScripts) ||
            (data.deviceId === remote.device.id && !Core.equal(states,data.baseStates))))
            throw Error("The saved revision has different contents in Sheets. Your local list is unchanged.");
        if (new Set(devices.map(d => d.id)).size !== devices.length || devices.some(d => !/^d-[a-f0-9-]{36}$/.test(d.id)))
            throw Error("Unexpected device data from Sheets.");
        return {scripts,states,devices,catalog:cleanCatalog(remote.catalog),bound,revision:remote.revision,deviceId:remote.device.id};
    }
    function mergedSnapshot(r) {
        const sameDevice = !data.deviceId || data.deviceId === r.deviceId;
        if (!sameDevice && !Core.equal(data.states, data.baseStates)) throw Error("Sync pending device edits with the original credential first.");
        const empty = data.baseScripts.length && data.scripts.length && !r.scripts.length;
        const sm = empty ? {merged:data.scripts,conflicts:[]} : Core.merge(data.baseScripts,data.scripts,r.scripts);
        const dm = empty && sameDevice ? {merged:data.states,conflicts:[]} : sameDevice ?
            Core.merge(data.baseStates,data.states,r.states) : {merged:r.states,conflicts:[]};
        if (sm.merged.length > Core.maxScripts) throw Error("The combined list exceeds 300 entries. Back up your local list and reduce it before syncing.");
        const keys = new Set(sm.merged.map(s => s.id));
        return {...data,...r, scripts:sm.merged, states:dm.merged.filter(s => keys.has(s.id)), baseScripts:r.scripts, baseStates:r.states,
            conflicts: empty ? [{id:"empty",kind:"empty"}] : [...sm.conflicts.map(c => ({...c,kind:"script"})),...dm.conflicts.map(c => ({...c,kind:"device"}))]};
    }
    function dirty() { return !Core.equal(data.scripts,data.baseScripts) || !Core.equal(data.states,data.baseStates); }
    function serverError(result) {
        const hints = {
            UNAUTHORIZED:"Check the credential for this device. The workbook owner can issue another one.",
            RATE_LIMIT:"The bridge is busy. Wait a minute before syncing again.",
            PROFILE_CORRUPT:"Ask the workbook owner to check Profiles and History.",
            PROFILE_FULL:"Back up the list and shorten long notes or URLs.",
            DEVICE_LIMIT:"Ask the workbook owner to review old devices.",
            CATALOG_DUPLICATE:"Ask the owner to check duplicate Catalog rows.",
            CATALOG_FULL:"Ask the owner to check the Catalog size.",
            BUSY:"Another update is running. Try again shortly.",
            SETUP_REQUIRED:"The owner needs to check the workbook setup."
        };
        const code = typeof result.code === "string" && Core.own(hints,result.code) ? result.code : "INVALID_RESPONSE";
        return Error("Sheets " + code + ". " + (hints[code] || "Check the deployment. Your local edits are retained."));
    }
    async function commit(next) {
        await localAdapter.set(CACHE_KEY,next);
        data = next;
    }
    function staleConnection() {
        clearTimeout(syncTimer); syncDue = false; connectionChanged = true;
        config = {...config,credential:""};
        if (secretInput) secretInput.value = "";
        updateAccess();
        notify("Connection changed in another tab. Reload before syncing or editing settings.",true);
    }
    async function ensureConnection() {
        if (storageFailure) throw Error("Storage could not be loaded. Check access and reload before syncing.");
        if (!storageReady) return;
        const saved = await localAdapter.get(CONFIG_KEY,{});
        if ((saved.endpoint || "") !== config.endpoint || (saved.auto !== false) !== config.auto ||
            (privateStore && (saved.credential || "") !== config.credential)) staleConnection();
        if (connectionChanged) throw Error("Connection changed in another tab. Reload before continuing.");
    }
    async function checkSnapshot() {
        if (disposed || connectionChanged) throw Error("Connection changed. Reload to continue.");
        // A second tab or webview may lack Web Locks. Never knowingly replace a newer saved edit.
        // Web Locks are origin-scoped. Userscript-manager storage can span both Torn hosts.
        const current = normalizeCache(await localAdapter.get(CACHE_KEY,blank()));
        if (!Core.equal(data,current)) {
            if (data.bound && data.bound !== current.bound) {staleConnection();throw Error("Another tab changed the profile. Reload to continue.");}
            data = current;
            throw Error("Another tab changed the list. Review it and sync again.");
        }
    }
    async function sync(candidate) {
        clearTimeout(syncTimer); syncDue = false;
        const target = candidate || config;
        if (connectionChanged) throw Error("Connection changed in another tab. Reload before syncing.");
        if (!target.endpoint || !target.credential) { notify("Open Settings to connect this device to Sheets. JSON import and export work offline."); return; }
        await lockLocal(async () => {
            await ensureConnection();
            await reload();
            if (data.conflicts.length) {renderList();throw Error("Resolve the conflicts in your list before syncing.");}
            if (data.bound && !data.bound.startsWith(target.endpoint+"|")) throw Error("This deployment belongs to another profile. Back up your list and use Start separate profile first.");
            notify("Syncing with Sheets…"); MyDebug.log({event:"Sync started", scripts:data.scripts.length});
            try {
                const remote = await request({action:"read"}, target);
                if (!remote.ok) throw serverError(remote);
                const r = responseData(remote,target);
                const next = mergedSnapshot(r);
                await checkSnapshot();
                await ensureConnection();
                if (candidate) {
                    await localAdapter.set(CONFIG_KEY,storedConfig(target));
                    config = target;
                    if (secretInput) syncForm(); else updateAccess();
                }
                if (next.conflicts.length) {
                    await commit(next);
                    notify("Open the ScriptLink list to choose which version to keep. No changes were sent.",true);
                    return;
                }
                let warning = remote.memberViewWarning, final = next;
                if (!Core.equal(next.scripts,r.scripts) || !Core.equal(next.states,r.states)) {
                    const result = await request({action:"save",baseRevision:r.revision,requestId:randomId(),
                        scripts:Core.records(next.scripts,[target.credential]),deviceStates:Core.deviceStates(next.states,[target.credential])},target);
                    await checkSnapshot();
                    await ensureConnection();
                    if (!result.ok && result.code === "CONFLICT") {
                        const newer = responseData(result,target);
                        if (newer.bound !== r.bound || newer.revision <= r.revision || newer.deviceId !== r.deviceId) throw Error("Unexpected conflict response. Local data retained.");
                        await commit(mergedSnapshot(newer));
                        notify("Another device saved first. Review your list and sync again.",true);
                        return;
                    }
                    if (!result.ok) throw serverError(result);
                    const saved = responseData(result,target);
                    if (saved.bound !== r.bound || saved.deviceId !== r.deviceId || saved.revision !== r.revision+1 ||
                        !Core.equal(saved.scripts,next.scripts) || !Core.equal(saved.states,next.states))
                        throw Error("Sheets did not confirm the expected list. Local edits retained. Sync again to check.");
                    final = {...next,...saved,baseScripts:saved.scripts,baseStates:saved.states};
                    warning = result.memberViewWarning;
                }
                await commit({...final,lastSync:new Date().toISOString()});
                failures = 0; retryAt = 0;
                const summary = data.scripts.length ? `Synced ${data.scripts.length} ${data.scripts.length === 1 ? "script" : "scripts"} with Sheets (revision ${data.revision}).` :
                    "Connected to Sheets. Your list is empty. Use Import or Add script. Installed scripts are not detected automatically.";
                notify(summary + (warning ? " Save any spreadsheet edits before refreshing the member tab." : ""), !!warning);
                MyDebug.log({event:"Sync completed",revision:data.revision,scripts:data.scripts.length});
            } catch (error) {
                failures++; retryAt = Date.now()+Math.min(900000,30000*2**Math.min(failures,5));
                throw error;
            } finally { renderList(); }
        });
    }
    function scheduleSync() {
        clearTimeout(syncTimer);
        if (disposed || connectionChanged || !storageReady || !config.auto || !config.endpoint || !config.credential || data.conflicts.length || document.hidden) return;
        // Coalesce network writes, never poll for DOM elements.
        syncTimer = setTimeout(() => {
            if (document.hidden || connectionChanged || disposed) return;
            if (busy) syncDue = true;
            else void action(sync);
        }, Math.max(3000,retryAt-Date.now()));
    }
    function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
    function button(text, fn, title) { const node = el("button", text); node.type = "button"; if (title) {node.title = title; node.setAttribute("aria-label", title);} node.addEventListener("click", event => event.isTrusted && void action(fn)); return node; }
    function select(options, value, handler) {
        const node = el("select"); for (const option of options) { const item = el("option", option); item.value = option; node.append(item); } node.value = value;
        if (handler) node.addEventListener("change", event => event.isTrusted && void action(() => handler(node.value))); return node;
    }
    function link(url, text, title) { const a = el("a", text); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = title || text; a.setAttribute("aria-label", title || text); return a; }
    function field(label, input) { const box = el("label", undefined, "sl-field"); box.append(el("span", label), input); return box; }
    function textInput(value = "", placeholder = "") { const input = el("input"); input.value = value; input.placeholder = placeholder; return input; }
    let listIndex;
    function indexRecords() {
        // Filters reuse the same index until the immutable snapshot changes.
        if (listIndex?.snapshot === data) return listIndex;
        const byId = new Map(), byName = new Map(), byURL = new Map();
        const k = (a,b) => JSON.stringify([a,b]);
        function add(r) {
            byId.set(r.id,r);
            if (r.namespace) byName.set(k(r.namespace,r.name),r);
            if (r.sourceUrl) byURL.set(k(r.sourceUrl,r.name),r);
        }
        const rows = data.scripts.map(r => ({...r,mine:true,faction:null}));
        rows.forEach(add);
        for (const c of data.catalog) {
            const entry = byId.get(c.id) || (c.namespace && byName.get(k(c.namespace,c.name))) ||
                (c.sourceUrl && byURL.get(k(c.sourceUrl,c.name)));
            if (entry) entry.faction ||= c;
            else {
                const row = {...Core.record(c),mine:false,faction:c};
                add(row); rows.push(row);
            }
        }
        rows.sort((a,b) => a.name.localeCompare(b.name));
        const stateMap = states => new Map(states.map(s => [s.id,s]));
        const states = stateMap(data.states);
        const other = data.devices.filter(d => d.id !== data.deviceId).map(d => ({label:d.label,states:stateMap(d.states)}));
        const packages = new Set();
        for (const row of rows) {
            row.terms = [row.name,row.tags,row.notes,row.category].join(" ").toLowerCase();
            row.status = states.get(row.id)?.status || "Unknown";
            row.groups = (row.faction?.packages || "").split(",").map(x => x.trim()).filter(Boolean);
            row.groups.forEach(x => packages.add(x));
        }
        return listIndex = {snapshot:data, rows, states, other, packages:[...packages].sort(), changed:dirty()};
    }
    function filtered() {
        return indexRecords().rows.filter(r => {
            if (view === "My scripts" && !r.mine) return false;
            if (view === "Faction supported" && !r.faction?.supported) return false;
            if (view === "Packages" && !r.groups.includes(packageFilter)) return false;
            if (Core.categories.includes(view) && r.category !== view) return false;
            return (statusFilter === "All statuses" || r.status === statusFilter) && (!search || r.terms.includes(search));
        });
    }
    function resetFilters(next = "All") {
        view = next; search = ""; packageFilter = ""; statusFilter = "All statuses"; visibleLimit = 24;
        searchInput.value = ""; statusSelect.value = statusFilter;
        renderList();
        if (nav?.scrollTo) nav.scrollTo(0,0);
        if (settingsHome) settingsHome.scrollTop = 0;
    }
    function renderList() {
        if (frame) {cancelAnimationFrame(frame);frame = 0;}
        if (!listArea || disposed) return;
        if (panel.hidden) {listArea.replaceChildren();listIndex = null;return;}
        const index = indexRecords();
        nav.querySelectorAll("button").forEach(b => {
            const active = b.textContent === view;
            b.classList.toggle("sl-active",active); b.setAttribute("aria-pressed",String(active));
        });
        listArea.replaceChildren();
        stats.replaceChildren();
        const pending = data.conflicts.length ? "Review needed" : index.changed ? "Changes pending" : data.lastSync ? "No pending changes" : "Local list";
        const last = data.lastSync && Number.isFinite(Date.parse(data.lastSync)) ?
            "Last sync " + new Date(data.lastSync).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) : "";
        stats.append(el("span",data.scripts.length+" in your list"),el("span",data.catalog.filter(c=>c.supported).length+" faction supported"),
            el("span",pending,index.changed || data.conflicts.length ? "sl-warning" : ""));
        if (last) stats.append(el("span",last));
        if (data.conflicts.length) renderConflicts();
        if (view === "Packages") {
            const names = index.packages;
            if (!names.includes(packageFilter)) packageFilter = names[0] || "";
            const tools = el("div",undefined,"sl-row sl-package");
            if (names.length) {
                tools.append(field("Faction package",select(names,packageFilter,v=>{packageFilter=v;visibleLimit=24;renderList();})),
                    button("Add package to my list",()=>addMany(filtered())));
            } else tools.append(el("p","No packages yet. The owner can add package names in Catalog column K."));
            listArea.append(tools);
        }
        const rows = filtered();
        listCount.textContent = rows.length + (rows.length === 1 ? " script" : " scripts");
        clearFilters.hidden = !(searchInput.value || view !== "All" || statusFilter !== "All statuses");
        if (!rows.length && !(view === "Packages" && !index.packages.length)) {
            const empty = el("div",undefined,"sl-empty");
            const any = data.scripts.length || data.catalog.length;
            empty.append(el("strong",any ? "No matching scripts" : "Your script list is empty"),
                el("p",any ? "Clear the filters to see all available scripts." :
                "Sync a saved list or import a Tampermonkey or TornPDA export. You can also add scripts one at a time. Installation status is set manually."));
            if (any) empty.append(button("Show all scripts",()=>resetFilters()));
            listArea.append(empty);
        }
        const frag = document.createDocumentFragment();
        for (const r of rows.slice(0,visibleLimit)) frag.append(scriptCard(r,index));
        listArea.append(frag);
        if (rows.length>visibleLimit) {
            const more = button("Show "+Math.min(24,rows.length-visibleLimit)+" more ("+visibleLimit+" of "+rows.length+")",()=>{
                const start = visibleLimit, batch = document.createDocumentFragment();
                visibleLimit += 24;
                for (const r of rows.slice(start,visibleLimit)) batch.append(scriptCard(r,index));
                more.before(batch);
                if (visibleLimit>=rows.length) more.remove();
                else more.textContent = "Show "+Math.min(24,rows.length-visibleLimit)+" more ("+visibleLimit+" of "+rows.length+")";
                listArea.querySelectorAll("article")[start]?.focus({preventScroll:true});
            });
            more.className = "sl-more"; listArea.append(more);
        }
        if (busy) setBusy();
    }
    function scriptCard(r,index) {
        const card = el("article",undefined,"sl-card");
        card.tabIndex = -1;
        const head = el("div",undefined,"sl-row sl-cardhead");
        head.append(el("strong",r.name), el("span",r.category,"sl-chip"));
        if (r.faction?.supported) head.append(el("span","Faction supported","sl-chip sl-supported"));
        if (r.sourceUrl) head.append(link(r.sourceUrl,"Source ↗","Source page for "+r.name));
        if (r.downloadUrl) head.append(link(r.downloadUrl,"Install ↗","Open installer for "+r.name));
        const meta = [r.mine ? "In your list" : "Catalog only", r.compatibility === "Unknown" ? "Compatibility unknown" : r.compatibility === "Both" ? "Desktop and TornPDA" : r.compatibility];
        if (r.version) meta.push("Reference v"+r.version);
        card.append(head,el("p",meta.join(" · "),"sl-muted"));
        if (r.tags) card.append(el("p", "Tags · " + r.tags));
        if (r.notes) card.append(el("p", r.notes));
        if (r.faction?.version) card.append(el("p", "Faction reference v"+r.faction.version+(r.faction.reviewedAt ? " · Reviewed "+r.faction.reviewedAt : ""), "sl-muted"));
        if (!r.sourceUrl && !r.downloadUrl) card.append(el("p", "No public source link. "+(r.mine ? "Use Edit to add one." : "Ask the catalog owner for a link."), "sl-warning"));
        const controls = el("div",undefined,"sl-row sl-actions");
        if (r.mine) {
            const state = index.states.get(r.id);
            controls.append(field("This device (manual)",select(Core.statuses,r.status,value=>change(()=>{
                if (!data.scripts.some(s => s.id === r.id) || !Core.equal(state,data.states.find(s=>s.id===r.id))) throw Error("Device status changed. Review the list again.");
                data.states = data.states.filter(s => s.id !== r.id);
                data.states.push({id:r.id,status:value,version:state?.version || "",checkedAt:new Date().toISOString()});
            }))),button("Edit",()=>showEditor(r)),button("Remove from list",async()=>{
                if (!confirm("Remove "+r.name+" from your shared list and clear its device status entries? The installed script will stay on the device.")) return;
                await change(()=>{
                    if (!Core.equal(data.scripts.find(s=>s.id===r.id),Core.record(r))) throw Error("This script changed. Review it again.");
                    data.scripts = data.scripts.filter(s => s.id !== r.id); data.states = data.states.filter(s => s.id !== r.id);
                });
            }));
            if (state?.version) card.append(el("p","This device · v"+state.version,"sl-muted"));
            for (const d of index.other) {
                const other = d.states.get(r.id);
                if (other) card.append(el("p",d.label+" · "+other.status+(other.version?" v"+other.version:"")+
                    (other.checkedAt ? " · "+new Date(other.checkedAt).toLocaleDateString() : ""),"sl-muted"));
            }
        } else controls.append(button("Add to my list",()=>addMany([r])));
        card.append(controls);
        return card;
    }
    async function addMany(rows, overwrite = false) {
        if (!rows.length) throw new Error("No scripts to add. Import a supported Torn script export or use Add script.");
        let added = 0, updated = 0, kept = 0;
        await change(() => {
            for (const raw of rows) {
                const r = Core.record(raw, [config.credential]), existing = data.scripts.find(s => Core.identityEqual(s, r));
                if (!existing) {data.scripts.push(r); added++;}
                else if (overwrite) {data.scripts[data.scripts.indexOf(existing)] = {...r, id: existing.id}; updated++;}
                else kept++;
            }
        });
        notify(`${added} added; ${updated} updated; ${kept} already in your list. New entries start with unknown installation status on this device.${config.endpoint && config.credential ? " Use Sync now to send changes to Sheets." : " Connect in Settings to sync with Sheets."}`);
    }
    function sameConflict(current, shown) {
        return !!current && current.id === shown.id && current.kind === shown.kind &&
            ["base","local","remote"].every(key => Core.equal(current[key] ?? null, shown[key] ?? null));
    }
    function renderConflicts() {
        const box = el("section", undefined, "sl-conflicts"); box.append(el("h3", "Choose which version to keep"));
        data.conflicts.forEach((conflict, index) => {
            const item = el("div", undefined, "sl-card");
            if (conflict.kind === "empty") {
                item.append(el("strong","Sheets returned an empty list"),
                    el("p", "Your " + data.scripts.length + " saved entries are still on this device. Back them up before deciding."),
                    button("Keep this device’s list", () => change(() => {
                        if (!sameConflict(data.conflicts[index],conflict)) throw Error("The conflict changed. Review it again.");
                        data.conflicts.splice(index,1);
                    },true)),
                    button("Accept empty list", async () => {
                        if (!confirm("Clear the local list to match Sheets? Back up your list first.")) return;
                        await change(() => {
                            if (!sameConflict(data.conflicts[index],conflict)) throw Error("The conflict changed. Review it again.");
                            data.scripts = []; data.states = []; data.conflicts.splice(index,1);
                        },true);
                    }));
                box.append(item); return;
            }
            item.append(el("strong", conflict.kind === "device" ? "Device status conflict" : (conflict.local?.name || conflict.remote?.name || "Removed script")));
            for (const side of ["local", "remote"]) {
                const value = conflict[side];
                item.append(el("pre", side + ": " + (value ? JSON.stringify(value, null, 2) : "Removed")), button("Keep " + side, () => change(() => {
                    const current = data.conflicts[index]; if (!sameConflict(current,conflict)) throw new Error("Conflict list changed; review again.");
                    const key = conflict.kind === "device" ? "states" : "scripts";
                    data[key] = data[key].filter(r => r.id !== conflict.id);
                    if (value) data[key].push(conflict.kind === "device" ? Core.deviceStates([value])[0] : Core.record(value));
                    data.conflicts.splice(index, 1);
                }, true)));
            }
            box.append(item);
        }); listArea.append(box);
    }
    function showEditor(raw = null) {
        const old = panel.querySelector(".sl-editor"); if (old) old.remove();
        const editOriginal = raw ? Core.record(raw) : null;
        const editEpoch = profileEpoch;
        const originalState = raw ? data.states.find(s => s.id === raw.id) : null;
        const box = el("section", undefined, "sl-editor sl-card"), form = el("form");
        box.append(el("h3", raw ? "Edit script" : "Add a Torn script"));
        const controls = {
            name: textInput(raw?.name || ""), namespace: textInput(raw?.namespace || ""), sourceUrl: textInput(raw?.sourceUrl || "", "https://greasyfork.org/... or https://github.com/..."),
            downloadUrl: textInput(raw?.downloadUrl || ""), version: textInput(raw?.version || ""), category: select(Core.categories, raw?.category || "Uncategorized"),
            tags: textInput(raw?.tags || "", "trading, abroad, inventory"), compatibility: select(Core.platforms, raw?.compatibility || "Unknown"), notes: el("textarea")
        };
        controls.notes.value = raw?.notes || "";
        const labels = {name: "Name", namespace: "Namespace (optional)", sourceUrl: "Public source page", downloadUrl: "Public installation URL (optional)", version: "Reference version (optional)", category: "Category", tags: "Tags", compatibility: "Compatibility (your assessment)", notes: "Notes (never put credentials here)"};
        for (const [key, input] of Object.entries(controls)) form.append(field(labels[key], input));
        const torn = el("input"); torn.type = "checkbox"; torn.checked = !!raw;
        form.append(field("I confirm this is a script used for Torn", torn));
        const installedVersion = textInput(data.states.find(s => s.id === raw?.id)?.version || "");
        if (raw) form.append(field("Installed version on this device (manual, optional)", installedVersion));
        form.append(button("Save script", async () => {
            if (!torn.checked) throw new Error("Confirm that this script is for Torn.");
            const value = {}; for (const [key, input] of Object.entries(controls)) value[key] = input.value;
            if (!value.name.trim()) throw new Error("Enter the script name.");
            for (const key of ["sourceUrl", "downloadUrl"]) if (value[key] && !Core.publicUrl(value[key], [config.credential])) throw new Error("The " + labels[key] + " is not an allowed public source URL, or contains a possible credential.");
            const r = Core.record({...value, ...(raw ? {id: raw.id} : {})}, [config.credential]);
            await change(() => {
                const current = data.scripts.find(s => s.id === r.id);
                if (editEpoch !== profileEpoch) throw Error("The profile changed. Reopen the editor.");
                if (editOriginal && !Core.equal(current, editOriginal)) throw new Error("This script changed in another tab. Reopen Edit to avoid overwriting it.");
                if (data.scripts.some(s => (!raw || s.id !== r.id) && Core.identityEqual(s, r))) throw new Error("This script is already in your list.");
                data.scripts = data.scripts.filter(s => s.id !== r.id); data.scripts.push(r);
                if (raw && installedVersion.value.trim() !== (originalState?.version || "")) {
                    const prior = data.states.find(s => s.id === r.id);
                    if (!Core.equal(prior,originalState)) throw Error("Device status changed. Reopen Edit.");
                    data.states = data.states.filter(s => s.id !== r.id);
                    data.states.push({id:r.id,status:prior?.status || "Unknown",version:Core.scrub(installedVersion.value,40),checkedAt:new Date().toISOString()});
                }
            }); box.remove();
            if (!raw) resetFilters("My scripts");
            notify("Script saved. Review your list before sharing it.");
        }), button("Cancel", () => box.remove()));
        form.addEventListener("submit", event => event.preventDefault()); box.append(form); revealSection(box); controls.name.focus();
    }
    function revealSection(box) {
        if (!wd?.mounted) {showSettings = false; settingsArea.hidden = true;}
        settingsButton?.setAttribute("aria-expanded","false");
        listArea.before(box);
        const heading = box.querySelector("h3");
        if (heading) {heading.tabIndex = -1; heading.focus();}
        if (typeof box.scrollIntoView === "function") box.scrollIntoView({block: "start"});
    }
    function decodeHeader(encoded) {
        const max = 540000;
        let base64 = encoded.slice(0,max).replace(/\s/g,"");
        const partial = encoded.length>max;
        if (partial) base64 = base64.slice(0,base64.length - base64.length%4);
        const binary = atob(base64), bytes = new Uint8Array(binary.length);
        for (let i=0;i<bytes.length;i++) bytes[i] = binary.charCodeAt(i);
        return new TextDecoder("utf-8",{fatal:true}).decode(bytes,{stream:partial});
    }
    function importFileText(text, filename) {
        if (typeof text !== "string" || text.length > 20 * 1024 * 1024) throw new Error("File is too large (20 MB maximum).");
        if (text.trimStart().startsWith("{")) {
            const backup = JSON.parse(text);
            // Tampermonkey's JSON export stores UTF-8 userscript source as base64.
            // Read only headers and public source URLs. Ignore storage, options,
            // enabled flags, UUIDs and all other manager-specific settings.
            if (backup.created_by === "Tampermonkey") {
                if (String(backup.version) !== "1" || !Array.isArray(backup.scripts) || backup.scripts.length > Core.maxScripts) throw new Error("Unsupported Tampermonkey backup format or script count.");
                const records = []; let skipped = 0;
                for (const item of backup.scripts) {
                    try {
                        if (!item || typeof item.source !== "string") {skipped++; continue;}
                        // Limit base64 decoding to the header window, not the entire script body.
                        const source = Core.meta(item.source) ? item.source : decodeHeader(item.source);
                        const record = Core.fromSource(source, {name: item.name, url: item.file_url});
                        if (record) records.push(record); else skipped++;
                    } catch (_) {skipped++;}
                }
                return {records: Core.dedupe(records), skipped, kind: "Tampermonkey", hasCode: true};
            }
        }
        return Core.importText(text, filename);
    }
    async function importFiles(files) {
        if (!files.length) return;
        if (files.length > 300 || files.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024) throw new Error("Select at most 300 files, totaling no more than 25 MB.");
        let rows = [], skipped = 0;
        const issues = [];
        for (const file of files) {
            const name = Core.scrub(file.name, 120, [config.credential]);
            if (/\.zip$/i.test(file.name)) {issues.push(name + ": Extract your Tampermonkey ZIP first, then select its .user.js files. Do not select options or storage files."); continue;}
            if (file.size > 20 * 1024 * 1024) {issues.push(name + ": File exceeds the 20 MB limit."); continue;}
            try {
                const parsed = importFileText(await file.text(), file.name); rows.push(...parsed.records); skipped += parsed.skipped;
            } catch (_) {
                // Parsing errors can contain snippets of private JSON. Never log them.
                issues.push(name + ": Could not read this file as a ScriptLink manifest, Tampermonkey JSON backup, TornPDA script export, or Torn userscript.");
            }
        }
        pendingImport = Core.dedupe(rows);
        const old = panel.querySelector(".sl-import-preview"); if (old) old.remove();
        const importEpoch = profileEpoch;
        const box = el("section", undefined, "sl-import-preview sl-card");
        const overwrite = el("input"); overwrite.type = "checkbox";
        box.append(el("h3", "Review sanitized import"), el("p", `${pendingImport.length} Torn scripts found; ${skipped} unrecognized or non-Torn entries skipped. ${issues.length} files could not be imported. Source code, API keys and manager settings are excluded.`));
        if (issues.length) {const list = el("ul"); issues.forEach(issue => list.append(el("li", issue))); box.append(list);}
        if (pendingImport.length) {
            const preview = el("textarea"); preview.readOnly = true; preview.setAttribute("aria-label", "Sanitized import preview"); preview.value = JSON.stringify(Core.manifest(pendingImport, [config.credential]), null, 2); preview.style.height = "180px";
            box.append(field("Replace metadata for matching entries (default keeps existing entries)", overwrite), preview, button("Import these entries", async () => {
                if (profileEpoch !== importEpoch) throw Error("The profile changed. Select your files again.");
                await addMany(pendingImport, overwrite.checked);
                pendingImport = []; box.remove();
                resetFilters("My scripts");
            }));
        } else box.append(el("p", "Nothing to import. Choose a Tampermonkey JSON backup, TornPDA script export, ScriptLink manifest, or userscripts with an explicit torn.com match. You can also use Add script."));
        box.append(button("Cancel", () => {pendingImport = []; box.remove();}));
        revealSection(box);
        notify(pendingImport.length ? "Review the import preview below, then click Import these entries to save your list." : (issues[0] || "No Torn scripts found. See the import preview for guidance."), !pendingImport.length);
        MyDebug.log({event: "Import preview ready", accepted: pendingImport.length, skipped, failedFiles: issues.length});
    }
    function exportList(rows, label) {
        if (rows.length > Core.maxScripts) throw Error("This view has more than 300 scripts. Filter by category or use Backup my list.");
        const payload = JSON.stringify(Core.manifest(rows, [config.credential], label), null, 2);
        const box = el("section", undefined, "sl-export sl-card"), text = el("textarea"); text.readOnly = true; text.value = payload; text.style.height = "200px";
        const url = URL.createObjectURL(new Blob([payload], {type: "application/json"}));
        const a = link(url, "Download sanitized JSON"); a.removeAttribute("target"); a.download = "Torn_ScriptLink_" + new Date().toISOString().slice(0, 10) + ".json";
        box.append(el("h3", "Backup / share this list"), el("p", "Review before sharing. Credentials, device identity, installation states and script code are not included. This is a ScriptLink manifest, not a TornPDA installer backup."), a);
        if (isPDA && window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === "function") box.append(button("Save / share JSON in TornPDA", async () => {
            const bytes = new TextEncoder().encode(payload); let binary = "";
            for (const byte of bytes) binary += String.fromCharCode(byte);
            const result = await window.flutter_inappwebview.callHandler("shareFile", {base64Data: btoa(binary), fileName: a.download});
            if (!result || result.status !== "success") throw new Error("Native file sharing is unavailable. Use Download or Copy JSON.");
        }));
        box.append(text,
            button("Copy JSON", async () => {
                const methods = [];
                if (typeof GM_setClipboard === "function") methods.push(()=>GM_setClipboard(payload,"text"));
                if (typeof GM !== "undefined" && typeof GM.setClipboard === "function") methods.push(()=>GM.setClipboard(payload,"text"));
                if (navigator.clipboard?.writeText) methods.push(()=>navigator.clipboard.writeText(payload));
                methods.push(()=>{text.disabled=false;text.select();return document.execCommand("copy");});
                for (const copy of methods) {
                    try {if (await copy() !== false) {notify("Sanitized manifest copied.");return;}} catch (_) {}
                }
                throw Error("Clipboard unavailable. Select the JSON and copy it manually.");
            }),
            button("Close preview", () => {URL.revokeObjectURL(url); box.remove();}));
        const old = panel.querySelector(".sl-export"); if (old) {const a = old.querySelector("a"); if (a) URL.revokeObjectURL(a.href); old.remove();}
        revealSection(box);
    }
    function protectedField() {
        const shell = el("span",undefined,"sl-secret");
        const shadow = shell.attachShadow({mode:"closed"});
        const input = textInput("", "Paste your device credential");
        input.type = "password"; input.autocomplete = "off"; input.spellcheck = false;
        input.setAttribute("aria-label","ScriptLink device credential");
        input.style.cssText = "box-sizing:border-box;display:block;width:100%;min-height:44px;padding:9px 11px;background:#08141e;border:1px solid #436477;border-radius:7px;color:#ecf7ff;font:16px system-ui;outline-color:#ffce80";
        for (const type of ["input","beforeinput","change","keydown","keyup","keypress","paste","copy","cut","compositionupdate","drop"])
            input.addEventListener(type,event => {if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();});
        shadow.append(input); secretInput = input;
        return shell;
    }
    function syncForm() {
        urlInput.value = config.endpoint;
        autoInput.checked = config.auto;
        secretInput.value = "";
        secretInput.placeholder = config.credential ? "Leave blank to keep this device credential" : "Paste your device credential";
        updateAccess();
    }
    function clearViews() {
        for (const node of panel.querySelectorAll(".sl-editor,.sl-import-preview,.sl-export")) {
            if (node.classList.contains("sl-export")) URL.revokeObjectURL(node.querySelector("a").href);
            node.remove();
        }
        pendingImport = []; resetFilters();
    }
    async function disconnect(reset) {
        if (reset && !confirm("Have you backed up unsynced changes? This clears the local list and connection on this device. Sheets will keep its copy.")) return;
        clearTimeout(syncTimer); syncDue = false;
        await lockLocal(async () => {
            await ensureConnection();
            const next = reset ? emptyConfig() : {...config,credential:""};
            if (reset) await reload();
            if (reset && typeof nativeStorage?.setMany === "function") {
                const fresh = blank();
                let ok;
                try {ok = (await nativeStorage.setMany({[CONFIG_KEY]:next,[CACHE_KEY]:fresh})) !== false;} catch (_) {}
                if (!ok) throw Error("Native storage could not reset this profile. Check storage and try again.");
                data = fresh;
            } else {
                // Disconnect first. A failed second write must leave the list recoverable.
                await localAdapter.set(CONFIG_KEY,next);
                config = next; syncForm();
                if (reset) await commit(blank());
            }
            config = next; syncForm(); retryAt = 0; failures = 0;
            if (reset) {profileEpoch++;clearViews();}
        });
        notify(reset ? "Local profile cleared. Connect another profile or import a backup." :
            "Disconnected. Your cached list is still available.");
    }
    function renderSettings() {
        if (settingsArea.childElementCount) return;
        const top = el("div",undefined,"sl-row sl-setting-title");
        accessBadge = el("span","","sl-chip");
        const openList = button("Open script list",async()=>{
            wd?.close(); await openPanel(true);
        });
        openList.className = "sl-open-list";
        top.append(el("h3","Sheets connection"),accessBadge,openList);
        settingsStatus = el("p","","sl-settings-status"); settingsStatus.setAttribute("aria-live","polite");
        settingsArea.append(top,el("p","Use the same member ID on both devices and a separate credential for each. No Torn API key is needed."),settingsStatus);
        urlInput = textInput(config.endpoint,"https://script.google.com/macros/s/.../exec");
        urlInput.autocomplete = "off"; urlInput.spellcheck = false;
        autoInput = el("input"); autoInput.type = "checkbox";
        const form = el("div",undefined,"sl-form");
        form.append(field("Apps Script deployment URL",urlInput),field("Device credential",protectedField()),
            field("Sync after edits and when returning to Torn",autoInput));
        const actions = el("div",undefined,"sl-row sl-connection-actions");
        const save = button("Save connection and sync",async()=>{
            const newEndpoint = endpoint(urlInput.value);
            const entered = secretInput.value.trim();
            if (newEndpoint !== config.endpoint && !entered) throw Error("Enter a credential for this deployment.");
            const credential = entered || config.credential;
            if (!credentialValid(credential)) throw Error("Paste the device credential issued by the workbook owner.");
            await sync({endpoint:newEndpoint,credential,auto:autoInput.checked});
        });
        save.className = "sl-primary";
        actions.append(save,button("Disconnect",()=>disconnect(false)),button("Start separate profile",()=>disconnect(true)));
        const info = el("p", "List storage · "+storageName+". "+(privateStore ? "The script manager stores your credential privately." :
            "Your credential stays in memory. Enter it again after a reload.")+" Backups exclude credentials. ","sl-muted");
        info.append(link("https://policies.google.com/terms","Google terms ↗"));
        settingsArea.append(form,actions,info,el("p","Imports need an explicit Torn match. Check the source before installing a script.","sl-muted"));
        const debug = el("div",undefined,"sl-row sl-debug");
        debug.dataset.wdDiagnostics = "";
        debug.append(button("🪲",()=>MyDebug.toggleView(),"Open debugger"));
        const copy = el("button","📋 Copy Logs to Clipboard"); copy.type = "button";
        copy.addEventListener("click",function(event){ if (event.isTrusted) void MyDebug.copy(this); });
        const slot = el("div"); slot.id = "torn-scriptlink-support-slot";
        localTip = deckSupport("link");slot.append(localTip);
        debug.append(copy,slot); settingsArea.append(debug);
        syncForm();
    }
    function joinDeck() {
        const slot = settingsArea.querySelector("#torn-scriptlink-support-slot");
        if (!slot) return;
        wd = createDeckClient("link",MyDebug,()=>deckPanel(settingsArea,shown=>{
            if (!shown && settingsArea.parentNode !== settingsHome) settingsHome.prepend(settingsArea);
            settingsButton.setAttribute("aria-expanded",String(shown || showSettings));
        }),joined=>{
            if (joined) localTip.remove();
            else if (localTip.parentNode !== slot) slot.append(localTip);
        },()=>connectionChanged ? "paused" : config.credential ? (privateStore ? "configured" : "session") : "missing");
    }
    function showLocalSettings() {
        if (wd?.select()) return;
        showSettings = !showSettings;
        settingsArea.hidden = !showSettings;
        settingsButton.setAttribute("aria-expanded",String(showSettings));
        if (showSettings) {
            settingsHome.scrollTop = 0;
            void actionIdle.then(()=>{ if (!settingsArea.hidden && !wd?.mounted) urlInput?.focus({preventScroll:true}); });
        } else if (secretInput) secretInput.value = "";
    }
    function closePanel() {
        panel.hidden = true; launch.hidden = false;
        if (secretInput && !wd?.mounted) secretInput.value = "";
        listArea.replaceChildren(); listIndex = null;
        launch.setAttribute("aria-expanded","false"); launch.focus({preventScroll:true});
    }
    async function openPanel(fromDeck = false) {
        if (!panel.hidden && !fromDeck) {closePanel();return;}
        panel.hidden = false; launch.hidden = true;
        launch.setAttribute("aria-expanded","true");
        if (fromDeck) {showSettings = false;settingsArea.hidden = true;settingsHome.scrollTop = 0;settingsButton.setAttribute("aria-expanded","false");}
        try {await reload();} finally {
            renderList();
            if (!panel.hidden) panel.querySelector(".sl-close").focus({preventScroll:true});
        }
        if (!fromDeck && (!data.lastSync || Date.now()-Date.parse(data.lastSync)>300000)) scheduleSync();
    }
    function mount() {
        if (!document.body || disposed) return;
        if (root) {if (!root.isConnected) document.body.append(root); return;}
        if (document.getElementById?.("torn-scriptlink")) {dispose();return;}
        root = el("div"); root.id = "torn-scriptlink";
        const style = el("style"); style.textContent = `#torn-scriptlink,#torn-scriptlink-settings{
    --wd-bg:#080f17;--wd-card:#10212e;--wd-edge:#305062;--wd-ink:#ecf7ff;--wd-dim:#a9bfd0;
    --wd-cyan:#75ebef;--wd-alert:#ffce80;--wd-pad:18px;
    color-scheme:dark;color:var(--wd-ink);font:14px/1.5 system-ui,sans-serif;text-align:left;
    overflow-wrap:anywhere;letter-spacing:normal;text-shadow:none}
#torn-scriptlink{position:relative;isolation:isolate;z-index:2147483000}
:is(#torn-scriptlink,#torn-scriptlink-settings) *{box-sizing:border-box;min-width:0}
:is(#torn-scriptlink,#torn-scriptlink-settings) [hidden]{display:none!important}
:is(#torn-scriptlink,#torn-scriptlink-settings) :is(button,input,select,textarea){
    color:var(--wd-ink);text-shadow:none;border:1px solid var(--wd-edge);border-radius:7px;
    min-height:40px;margin:0;max-width:100%;padding:8px 12px;font:500 14px/1.35 system-ui;
    background:#08141e;box-shadow:none;text-transform:none;accent-color:var(--wd-cyan)}
:is(#torn-scriptlink,#torn-scriptlink-settings) button,#wdc-host #torn-scriptlink-settings button{
    display:inline-flex;align-items:center;justify-content:center;gap:5px;background:var(--wd-card);
    cursor:pointer;touch-action:manipulation;white-space:normal;font:600 13px/1.35 system-ui;padding:8px 12px;border-radius:7px;min-height:40px}
:is(#torn-scriptlink,#torn-scriptlink-settings) :disabled{opacity:.65;cursor:wait}
:is(#torn-scriptlink,#torn-scriptlink-settings) button:hover{border-color:#5dd8df;color:var(--wd-cyan)}
:is(#torn-scriptlink,#torn-scriptlink-settings) :focus-visible{outline:2px solid var(--wd-alert)!important;outline-offset:-2px}
:is(#torn-scriptlink,#torn-scriptlink-settings) a{color:var(--wd-cyan);text-decoration:underline;text-underline-offset:3px}
#torn-scriptlink .sl-launch{position:fixed;right:12px;bottom:max(84px,calc(76px + env(safe-area-inset-bottom)));
    padding:8px 12px;color:var(--wd-cyan);background:#0c1926;box-shadow:0 5px 30px #0008;border-radius:10px}
#torn-scriptlink .sl-panel{position:fixed;inset:0;margin:auto;display:flex;flex-direction:column;
    width:min(930px,96vw);height:min(760px,92vh);height:min(760px,92dvh);overflow:hidden;
    border:1px solid #3d6576;border-radius:16px;background:rgba(11,24,36,.97);padding:0;
    box-shadow:0 22px 80px #0009,0 0 0 150vmax rgb(3 10 16/.53)}
#torn-scriptlink .sl-body{display:flex;flex-direction:column;min-height:0;flex:auto;overflow:auto;overscroll-behavior:contain}
#torn-scriptlink .sl-body>*{flex:none}
#torn-scriptlink .sl-head,#torn-scriptlink .sl-row,#torn-scriptlink-settings .sl-row{display:flex;align-items:center;gap:10px;margin:0}
#torn-scriptlink .sl-head{flex:none;padding:11px var(--wd-pad);background:#112532;border-bottom:1px solid var(--wd-edge)}
#torn-scriptlink .sl-head strong{flex:1;font:650 19px/1.18 system-ui;letter-spacing:.01em}
#torn-scriptlink .sl-signal{width:11px;height:21px;transform:skew(-17deg);border-inline:4px solid var(--wd-cyan)}
#torn-scriptlink :is(.sl-version,.sl-count){font:600 12px/1.4 ui-monospace,monospace;letter-spacing:.06em;color:var(--wd-cyan)}
#torn-scriptlink .sl-close{font-size:23px;min-width:40px;padding:0}
#torn-scriptlink .sl-stats{padding:12px var(--wd-pad) 8px;display:flex;gap:5px 14px;align-items:center;flex-wrap:wrap;color:var(--wd-dim);font-size:13px}
#torn-scriptlink .sl-stats span:first-child{font-weight:650;color:var(--wd-ink)}
#torn-scriptlink .sl-stats span:nth-child(3){margin-left:auto}
#torn-scriptlink .sl-toolbar,#torn-scriptlink .sl-nav,#torn-scriptlink .sl-filters{display:flex;align-items:center;gap:7px;padding:0 var(--wd-pad) 12px}
#torn-scriptlink .sl-toolbar,#torn-scriptlink .sl-nav{overflow-x:auto;overscroll-behavior-x:contain;scrollbar-color:#426675 #0c1722;scrollbar-width:thin}
#torn-scriptlink .sl-toolbar button,#torn-scriptlink .sl-nav button{flex:none;white-space:nowrap}
#torn-scriptlink .sl-toolbar button:nth-child(4){margin-left:auto}
#torn-scriptlink button.sl-primary,#torn-scriptlink-settings button.sl-primary,#wdc-host #torn-scriptlink-settings .sl-primary{
    background:#174555;color:#a5f7fa;border-color:#509eaa}
#torn-scriptlink .sl-nav{background:var(--wd-bg);padding:4px 10px 1px;gap:3px}
#torn-scriptlink .sl-nav button{min-height:44px;background:none;border-color:transparent;border-radius:3px;color:#b1c8d7}
#torn-scriptlink .sl-nav button[aria-pressed=true]{background:#173443;border-bottom:3px solid var(--wd-cyan);color:var(--wd-ink)}
#torn-scriptlink .sl-nav button:hover{border-color:#5dd8df;color:var(--wd-cyan)}
#torn-scriptlink .sl-filters{padding:12px var(--wd-pad) 6px;flex-wrap:wrap}
#torn-scriptlink .sl-filters input{flex:1 1 180px}
#torn-scriptlink .sl-filters select{min-width:148px}
#torn-scriptlink .sl-filters .sl-count{padding:0 4px}
#torn-scriptlink .sl-row,#torn-scriptlink-settings .sl-row{flex-wrap:wrap}
#torn-scriptlink .sl-body .sl-scroll{flex:1 1 auto;min-height:150px;overflow:auto;overscroll-behavior:contain;
    scrollbar-color:#446477 #0d1821;padding:0 var(--wd-pad) var(--wd-pad)}
#torn-scriptlink .sl-card,#torn-scriptlink .sl-settings,#torn-scriptlink .sl-empty{border:1px solid #294451;background:#101f2c;
    border-radius:9px;padding:13px 16px;margin:9px 0}
#torn-scriptlink .sl-empty{background:linear-gradient(110deg,#17374a,#112431 70%);padding:22px}
#torn-scriptlink .sl-cardhead strong{flex:1 1 200px;font:600 16px/1.35 system-ui;color:#edfaff}
#torn-scriptlink .sl-cardhead a{display:inline-flex;align-items:center;min-height:36px;padding:0 3px}
#torn-scriptlink .sl-cardhead{gap:5px 12px}
#torn-scriptlink :is(p,h3),#torn-scriptlink-settings :is(p,h3){font:inherit;margin:5px 0;color:#bed3df}
#torn-scriptlink h3,#torn-scriptlink-settings h3{font:650 17px/1.35 system-ui;color:var(--wd-ink);margin:4px 0}
#torn-scriptlink .sl-chip,#torn-scriptlink-settings .sl-chip{display:inline-flex;color:#bed6e5;background:#173443;border:1px solid #2c5265;
    border-radius:5px;font:600 12px/1.4 system-ui;padding:3px 8px}
#torn-scriptlink .sl-supported,#torn-scriptlink-settings .sl-chip{color:var(--wd-cyan);background:#12303a;border-color:#366675}
#torn-scriptlink .sl-muted,#torn-scriptlink-settings .sl-muted{color:var(--wd-dim);font-size:13px}
#torn-scriptlink .sl-actions{border-top:1px solid #294451;margin-top:10px;padding-top:10px;gap:7px}
#torn-scriptlink .sl-actions .sl-field,#torn-scriptlink .sl-package .sl-field{flex-flow:row wrap;align-items:center;gap:8px;margin:0 auto 0 0}
#torn-scriptlink .sl-field,#torn-scriptlink-settings .sl-form .sl-field,#wdc-host #torn-scriptlink-settings .sl-form .sl-field{
    display:flex;flex-direction:column;align-items:stretch;gap:5px;margin:9px 0}
#torn-scriptlink .sl-field span,#torn-scriptlink-settings .sl-field span{font-size:13px;color:#bed1df}
#torn-scriptlink .sl-field:has(input[type=checkbox]),#torn-scriptlink-settings .sl-form label:last-child,#wdc-host #torn-scriptlink-settings .sl-form label:last-child{
    flex-direction:row-reverse;align-items:center;justify-content:flex-end;flex-wrap:nowrap;min-height:40px;gap:9px;cursor:pointer}
#torn-scriptlink .sl-field input[type=checkbox],#torn-scriptlink-settings .sl-field input[type=checkbox]{flex:none;width:20px;height:20px;min-height:20px;padding:0}
#torn-scriptlink .sl-more{width:100%;margin-top:3px}
#torn-scriptlink .sl-list{display:flow-root}
#torn-scriptlink textarea{width:100%;min-height:90px;resize:vertical}
#torn-scriptlink pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;font-size:12px;color:var(--wd-ink)}
#torn-scriptlink .sl-message,#torn-scriptlink-settings .sl-settings-status{
    font:13px/1.45 system-ui;color:#c5e1e9;background:#112934;border-left:3px solid #65d6d7;
    margin:6px var(--wd-pad);padding:8px 12px;max-height:84px;overflow:auto}
#torn-scriptlink-settings .sl-settings-status{margin:9px 0}
#torn-scriptlink .sl-message:empty,#torn-scriptlink-settings .sl-settings-status:empty{display:none}
#torn-scriptlink .sl-error,#torn-scriptlink .sl-warning,#torn-scriptlink-settings .sl-error,#torn-scriptlink-settings .sl-warn{color:var(--wd-alert);border-color:var(--wd-alert)}
#torn-scriptlink .sl-conflicts{border:1px solid var(--wd-alert);border-radius:9px;padding:10px}
#torn-scriptlink .sl-editor button,#torn-scriptlink .sl-import-preview button,#torn-scriptlink .sl-export button{margin:6px 7px 0 0}
#torn-scriptlink-settings .sl-setting-title h3{flex:1}
#torn-scriptlink-settings:not([data-wdc-panel]) .sl-open-list{display:none}
#torn-scriptlink-settings .sl-connection-actions{gap:7px;margin-bottom:12px}
#torn-scriptlink-settings .sl-debug{margin-top:12px;padding-top:12px;border-top:1px solid var(--wd-edge)}
#torn-scriptlink-settings .sl-form .sl-field input:not([type=checkbox]){width:100%;font-size:16px;min-height:44px;padding:9px 11px}
#torn-scriptlink-settings .sl-secret{display:block;width:100%}
#torn-scriptlink-settings #torn-scriptlink-support-slot{margin-left:auto}
@media(max-width:640px){
    #torn-scriptlink,#torn-scriptlink-settings{--wd-pad:12px}
    #torn-scriptlink .sl-panel{width:100%;height:100vh;height:100dvh;border:0;border-radius:0;
        padding:max(0px,env(safe-area-inset-top)) 0 max(0px,env(safe-area-inset-bottom))}
    #torn-scriptlink .sl-head{gap:7px;padding:8px var(--wd-pad)}
    #torn-scriptlink .sl-head strong{font-size:16px}
    #torn-scriptlink .sl-version{display:none}
    #torn-scriptlink .sl-stats{font-size:12px;padding-top:8px;gap:3px 10px}
    #torn-scriptlink .sl-stats span:nth-child(3){margin-left:0}
    #torn-scriptlink .sl-filters{display:grid;grid-template-columns:1fr auto;padding-top:9px}
    #torn-scriptlink .sl-filters input{grid-column:1 / -1;width:100%}
    #torn-scriptlink .sl-filters select{min-width:0;width:100%}
    #torn-scriptlink .sl-filters .sl-count{grid-column:2;grid-row:2}
    #torn-scriptlink .sl-filters button{grid-column:1 / -1}
    #torn-scriptlink .sl-toolbar{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;padding-bottom:8px}
    #torn-scriptlink .sl-toolbar button{grid-column:span 2;padding:7px 3px;white-space:normal}
    #torn-scriptlink .sl-toolbar button:nth-child(n+4){grid-column:span 3;margin-left:0}
    #torn-scriptlink .sl-stats span:last-child{overflow-wrap:anywhere}
    #torn-scriptlink .sl-card{padding:11px}
    #torn-scriptlink .sl-cardhead strong{flex-basis:100%}
    #torn-scriptlink .sl-actions .sl-field{width:100%;justify-content:space-between}
    #torn-scriptlink :is(input,select,textarea),#wdc-host #torn-scriptlink-settings input{font-size:16px}
    #torn-scriptlink button,#torn-scriptlink-settings button,#wdc-host #torn-scriptlink-settings button{min-height:44px;padding:8px 10px}
    #torn-scriptlink-settings .sl-setting-title .sl-open-list{flex-basis:100%}
    #torn-scriptlink-settings #torn-scriptlink-support-slot{margin-left:0}
}
@media(max-height:600px){
    #torn-scriptlink .sl-body .sl-scroll{overflow:visible;flex:none;min-height:0}
    #torn-scriptlink .sl-body{overscroll-behavior:contain}
}
`; root.append(style);
        launch = button("🔗 ScriptLink",()=>openPanel()); launch.className = "sl-launch";
        launch.setAttribute("aria-expanded","false");launch.setAttribute("aria-controls","sl-list-panel");
        panel = el("section",undefined,"sl-panel"); panel.hidden = true;panel.id = "sl-list-panel";
        panel.setAttribute("role","dialog");panel.setAttribute("aria-label","Torn ScriptLink");
        const head = el("div",undefined,"sl-head"), close = el("button","×","sl-close");
        close.type = "button";close.setAttribute("aria-label","Close ScriptLink");close.onclick = closePanel;
        settingsButton = button("Settings",showLocalSettings);
        settingsButton.setAttribute("aria-expanded","false");
        head.append(el("span",undefined,"sl-signal"),el("strong","Torn ScriptLink"),el("span","v"+APP_VERSION,"sl-version"),settingsButton,close);
        messageArea = el("p","","sl-message");messageArea.setAttribute("role","status");
        stats = el("div",undefined,"sl-stats");
        const toolbar = el("div",undefined,"sl-toolbar"), find = textInput("","Search names, tags and notes");
        find.setAttribute("aria-label","Search scripts"); find.type = "search";
        find.oninput = () => {
            search = find.value.trim().toLowerCase();visibleLimit = 24;
            if (typeof requestAnimationFrame !== "function") renderList();
            else if (!frame) frame = requestAnimationFrame(()=>{frame=0;renderList();});
        };
        searchInput = find;
        const file = el("input");file.type = "file";file.multiple = true;file.accept = ".json,.js,.txt,.zip";file.hidden = true;
        file.onchange = event => {
            if (!event.isTrusted) return;
            const files = Array.from(file.files || []);file.value = "";
            if (files.length) void importSelectedFiles(files);
        };
        const importButton = el("button","Import");importButton.type = "button";
        // The picker must open directly in the trusted click, before disabling inputs.
        importButton.addEventListener("click",event=>{if (event.isTrusted && !busy) file.click();});
        const syncNow = button("Sync now",sync);syncNow.className = "sl-primary";
        toolbar.append(syncNow, button("Add script",()=>showEditor()), importButton,
            button("Backup my list",()=>exportList(data.scripts,"My Torn scripts")),
            button("Export this view",()=>exportList(filtered(),view === "Packages" ? packageFilter : view)),file);
        nav = el("nav",undefined,"sl-nav");nav.setAttribute("aria-label","Script views");
        for (const label of ["All","My scripts","Faction supported","Packages",...Core.categories]) {
            const tab = button(label,()=>{view = label;visibleLimit = 24;renderList();tab.scrollIntoView?.({block:"nearest",inline:"nearest"});});
            nav.append(tab);
        }
        statusSelect = select(["All statuses",...Core.statuses],statusFilter,value=>{statusFilter=value;visibleLimit=24;renderList();});
        statusSelect.setAttribute("aria-label","Filter this device's status");
        const filters = el("div",undefined,"sl-filters");
        clearFilters = button("Clear filters",()=>resetFilters());clearFilters.hidden = true;
        listCount = el("span","","sl-count");listCount.setAttribute("aria-live","polite");
        filters.append(find,statusSelect,listCount,clearFilters);
        settingsHome = el("div",undefined,"sl-scroll");
        settingsArea = el("section",undefined,"sl-settings");settingsArea.id = "torn-scriptlink-settings";settingsArea.hidden = true;
        listArea = el("section",undefined,"sl-list");
        settingsHome.append(settingsArea,listArea);
        const body = el("div",undefined,"sl-body");
        body.append(stats,toolbar,nav,filters,messageArea,settingsHome);
        panel.append(head,body);root.append(launch,panel);document.body.append(root);
        renderSettings();joinDeck();
        const observer = new MutationObserver(()=>{
            if (disposed || !document.body) return;
            if (!root.isConnected) document.body.append(root);
            if (observedBody !== document.body) {
                wd?.destroy();wd = null;joinDeck();observe();
            }
        });
        let observedBody;
        function observe() {
            observer.disconnect();observedBody = document.body;
            observer.observe(document.documentElement,{childList:true});
            if (observedBody) observer.observe(observedBody,{childList:true});
        }
        observe();dataListeners.push(()=>observer.disconnect());
        panel.addEventListener("keydown",event=>{if (event.key==="Escape") {event.stopPropagation();closePanel();}});
        MyDebug.log({event:"Mounted",version:APP_VERSION,nativePDAStorage:!!nativeStorage});
    }
    function listen(target,name,handler) {
        target.addEventListener(name,handler);
        dataListeners.push(()=>target.removeEventListener(name,handler));
    }
    function dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(syncTimer);abortRequest?.();
        if (frame) cancelAnimationFrame(frame);
        for (const remove of dataListeners.splice(0)) {try {remove();} catch (_) {}}
        if (secretInput) secretInput.value = "";
        config = emptyConfig();
        wd?.destroy();wd = null;
        const anchor = panel?.querySelector(".sl-export a");
        if (anchor) URL.revokeObjectURL(anchor.href);
        root?.remove();MyDebug.destroy();
    }
    function queueReload() {
        if (disposed) return;
        pendingReload = true;
        if (busy) return;
        pendingReload = false;
        void action(async()=>{
            const previous = profileEpoch;
            await lockLocal(reload);
            if (previous !== profileEpoch) clearViews();
            else renderList();
        });
    }
    function bindLifecycle() {
        listen(document,"visibilitychange",()=>{
            if (document.hidden) {clearTimeout(syncTimer);return;}
            if (dirty() || !data.lastSync || Date.now()-Date.parse(data.lastSync)>300000) scheduleSync();
        });
        listen(window,"online",scheduleSync);
        listen(window,"pagehide",event=>{if (!event.persisted) dispose();else clearTimeout(syncTimer);});
        listen(window,"pageshow",event=>{if (event.persisted) {queueReload();scheduleSync();}});
        if (useGM && typeof GM_addValueChangeListener === "function") {
            for (const key of [CACHE_KEY,CONFIG_KEY]) {
                try {
                    const id = GM_addValueChangeListener(key,(_key,_prior,_value,remote)=>{
                        if (disposed || !remote) return;
                        if (key === CONFIG_KEY) staleConnection(); else queueReload();
                    });
                    if (typeof GM_removeValueChangeListener === "function") dataListeners.push(()=>GM_removeValueChangeListener(id));
                } catch (_) { MyDebug.log({event:"Storage listener unavailable"},"WARN"); }
            }
        } else if (!nativeStorage && !useGM) {
            listen(window,"storage",e=>{
                if (e.key === CONFIG_KEY || e.key === null) staleConnection();
                if (e.key === CACHE_KEY || e.key === null) queueReload();
            });
        }
    }
    async function start() {
        let warning = "";
        try {
            const [saved,cached] = await initialValues();
            if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw Error();
            if (saved.endpoint) endpoint(saved.endpoint);
            if (privateStore && saved.credential && !credentialValid(saved.credential)) throw Error();
            config = {endpoint:saved.endpoint || "",credential:privateStore && credentialValid(saved.credential) ? saved.credential : "",auto:saved.auto !== false};
            data = normalizeCache(cached);
            storageReady = true;
        } catch (_) {
            storageFailure = true;
            config = emptyConfig();
            warning = "Saved data could not be read. Check storage and your backup before editing. Automatic sync is paused.";
            MyDebug.log({event:"Storage unavailable"},"ERROR");
        }
        function ready() {
            mount();
            if (disposed) return;
            bindLifecycle();
            if (warning) notify(warning,true);
            else if (data.conflicts.length) notify("Review the saved conflicts in your list before syncing.",true);
            else if (config.endpoint && !config.credential) notify("Enter this device’s credential in Settings to sync. Your local list is available.");
            scheduleSync();
        }
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",ready,{once:true});
        else ready();
    }
    void start();

/**
 * File: userscript-debugger-module.js
 * Version: 1.0.5
 * Module ID: userscript-debugger-module
 * 2026-12-12: preserve named counters, filter private fields before clipping,
 * stop on focus loss or detach, batch watch paints and isolate debugger UI.
 * In-memory only. No network, storage, interception or independent matches.
 * Send reviewed event names, numeric counts/statuses and route templates only.
 * Never supply page text, raw responses, secrets, proxies or personal data.
 * Filters cannot identify arbitrary prose or private application identifiers.
 * Structural selectors are best effort. Review reports before sharing.
 * Limits below count UTF-16 units. Copy includes all retained entries.
 * Sample up to 8 changes per delivery, retain 40. Re-pick after replacement.
 * Host owns settings, donations and teardown. If GM_info.script.name is
 * unavailable use the literal host name. Bind once per mounted settings row.
 * Keep the toggle and Copy Logs to Clipboard beside the support controls.
 * Frozen API. log(message, level="INFO"), info/warn/error(message), clear(),
 * stopInspection() and destroy() return undefined. toggleView() returns
 * visibility. inspect(), inspectElement(node) and watchElement(node=selection)
 * return success booleans. getInspectionReport() returns plain text.
 * copy(button=null) and copyInspection(button=null) resolve to booleans.
 * Only use inspection on the page the user opened and is actively viewing.
 * Blur ends selection. Stop watch retains only selection lifecycle tracking.
 * Clipboard fallback briefly creates a read-only textarea in the page.
 * Reserved count labels are literal only as keys. Other ambiguous credential-
 * shaped names get distinct masked labels. No raw headers or stack traces.
 * Advanced Modular Userscript Debugger with optional DOM Inspector
 * Author: ShavedW00kie (Torn: ThaWookie [2954173] )
 * Namespace: https://github.com/ShavedW00kie/
 * Target: Embedded inside a Torn.com userscript IIFE (desktop and TornPDA).
 * License: BSD-3-Clause
 *
 * Copyright (c) 2026 ShavedW00kie
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 * 1. Redistributions of source code must retain the above copyright notice,
 *    this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the documentation
 *    and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software
 *    without specific prior written permission.
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
 * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
 * POSSIBILITY OF SUCH DAMAGE.
 *
 * Integration inside the host userscript's IIFE, AFTER this function definition:
 *   const MyDebug = initializeModularDebugger(GM_info.script.name);
 *   MyDebug.log("Ready");
 *   bugButton.addEventListener("click", () => MyDebug.toggleView());
 *   copyButton.addEventListener("click", function () { void MyDebug.copy(this); });
 *   // Optional: MyDebug.inspect(), MyDebug.inspectElement(element),
 *   // MyDebug.watchElement(element), MyDebug.stopInspection(), MyDebug.destroy().
 *
 * This file is a source module, not an independently installable userscript.
 * The host userscript supplies its own ==UserScript== metadata and IIFE.
 */
function initializeModularDebugger(scriptNamespace) {
    "use strict";
    if (scriptNamespace === undefined) scriptNamespace = "App";


    const randomId = (() => {
        try {
            if (typeof crypto !== "undefined" && crypto.randomUUID) {
                return crypto.randomUUID().replace(/-/g, "");
            }
        } catch (_) { /* WebView fallback. */ }
        return Math.random().toString(36).slice(2) + Date.now().toString(36);
    })();
    const id = `tw-debug-${randomId}`;
    const LIMITS = Object.freeze({
        buffer: (10 * 1024 * 1024) - (900 * 1024),
        entry: 64 * 1024,
        renderEntries: 180,
        renderChars: 128 * 1024,
        report: 15000,
        html: 6000,
        parents: 6,
        children: 12,
        nodes: 65,
        mutations: 40
    });
    const state = {
        logs: [], head: 0, length: 0, destroyed: false, 
        controls: new Map(), frames: new Set(), statuses: new Map(), resizeObserver: null,
        root: null, logArea: null, inspector: null, inspectorText: null,
        style: null, statusBar: null, highlight: null,
        panelMode: "logs", selected: null, picking: false,
        watching: false, changeLog: [],
        observer: null, parentObserver: null, uiObserver: null,
        observedBody: null, renderPending: false,
        pendingMutations: 0, mutationLogPending: false,
        viewportListeners: false, highlightPending: false
    };
    const SENSITIVE = /(?:key$|headers?|payload|postdata|requestbody|response(?!Status|Time|Code|Count)|body$|private|^form|formData|value$|^text$|pageText|innerText|textContent|html|stack|url|href|query|^data$|api[_-]?key|apikey|token|auth|authorization|cookie|secret|passwd|password|csrf|session|bearer|credential|client[_-]?secret|refresh[_-]?token|access[_-]?token)/i;
    const SAFE_ATTRIBUTES = new Set([
        "id", "class", "role", "type", "aria-expanded",
        "aria-hidden", "data-testid", "data-test", "data-role", "data-state"
    ]);

    /* ---------- Redacted, bounded logging ---------- */
    const counters = new Set(["outsideContainer", "comparisonErrors"]);
    const namespace = typeof scriptNamespace === "string" ? redact(scriptNamespace) : "App";
    function redact(value) {
        const text = String(value);
        // Drop whole credential-bearing lines, including multi-cookie tails.
        // Match each assignment name once even on long repeated input.
        const clean = /[:=]|\b(?:bearer|basic|apikey)\s/i.test(text) ?
            text.split(/\r?\n/).map(line => {
                if (/\b(?:bearer|basic|apikey)\s/i.test(line)) return "[REDACTED]";
                const assignment = /(?:^|[^\w-])([\w-]+)["']?\s*[:=]/g;
                let match;
                while ((match = assignment.exec(line))) {
                    if (SENSITIVE.test(match[1])) return "[REDACTED]";
                    assignment.lastIndex--; // Reuse the delimiter for chained assignments.
                }
                return line;
            }).join("\n") : text;
        return clean
            .replace(/(?:[a-z][\w+.-]{0,20}:\/\/|\/\/|(?:^|\s)\/[^\s?]*[?#]|\?\w+=|\b(?:data|javascript|mailto):)[^\s]*/gi, "[URL OMITTED]")
            .replace(/(^|[^A-Za-z0-9])[A-Za-z0-9]{16}(?![A-Za-z0-9])/g, "$1[POSSIBLE KEY REDACTED]");
    }
    function fieldName(result, key) {
        const base = counters.has(key) ? key : trim(redact(key), 160);
        let name = base;
        for (let i = 2; Object.prototype.hasOwnProperty.call(result, name); i++) name = base + "#" + i;
        return name;
    }

    // Does not call getters or toJSON. Proxies can still execute traps; never
    // deliberately pass hostile proxies to an in-process diagnostic function.
    function safeSerialize(value) {
        let remaining = 240;
        const path = new WeakSet();
        function visit(item, depth) {
            if (--remaining < 0) return "[Traversal limit]";
            if (typeof item === "string") return trim(redact(item), 8192);
            if (typeof item === "number" && /^\d{16}$/.test(String(item))) return "[POSSIBLE KEY REDACTED]";
            if (item === null || typeof item === "boolean" || typeof item === "number") return item;
            if (typeof item === "undefined") return "[undefined]";
            if (typeof item === "bigint" || typeof item === "symbol") return redact(item);
            if (typeof item === "function") return "[Function]";
            if (path.has(item)) return "[Circular]";
            if (depth >= 5) return "[Depth limit]";
            path.add(item);
            try {
                const result = Object.create(null);
                let count = 0;
                // Lazy stack formatting can invoke custom message/name getters.
                if (item instanceof Error) {
                    for (const key of ["name", "message"]) {
                        const d = Object.getOwnPropertyDescriptor(item, key);
                        result[key] = d && "value" in d ? visit(d.value, depth + 1) : "[Unavailable/accessor]";
                    }
                    result.stack = "[REDACTED]";
                }
                if (typeof Node === "function" && item instanceof Node) return "[DOM omitted]";
                // for-in permits early exit without allocating Object.keys for
                // every property. Reflection itself is not a hard time limit.
                for (const key in item) {
                    if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
                    if (++count > 40 || remaining <= 0) { result["[Truncated]"] = true; break; }
                    const descriptor = Object.getOwnPropertyDescriptor(item, key);
                    if (item instanceof Error && ["name", "message", "stack"].includes(key)) continue;
                    result[fieldName(result, key)] = SENSITIVE.test(key) ? "[REDACTED]"
                        : descriptor && "value" in descriptor ? visit(descriptor.value, depth + 1) : "[Accessor omitted]";
                }
                return result;
            } catch (_) { return "[Unserializable]"; }
            finally { path.delete(item); }
        }
        try {
            if (typeof value === "string") return trim(redact(value), LIMITS.entry);
            return JSON.stringify(visit(value, 0));
        } catch (_) { return "[Unserializable]"; }
    }
    function scheduleFrame(callback) {
        if (state.destroyed) return;
        if (typeof requestAnimationFrame !== "function") { callback(); return; }
        const handle = requestAnimationFrame(() => {
            state.frames.delete(handle);
            if (!state.destroyed) callback();
        });
        state.frames.add(handle);
    }
    function trim(text, max) {
        text = String(text);
        return text.length > max ? `${text.slice(0, Math.max(0, max - 17))}[TRUNCATED]` : text;
    }
    function log(message, level = "INFO") {
        if (state.destroyed) return;
        const label = typeof level === "string" && /^(INFO|WARN|ERROR|DEBUG)$/i.test(level) ? level.toUpperCase() : "INFO";
        const timestamp = new Date().toISOString();
        const entry = trim(`[${timestamp}] [${label}] ${safeSerialize(message)}`, LIMITS.entry);
        const size = entry.length + 1;
        while (state.head < state.logs.length && state.length + size > LIMITS.buffer) {
            state.length -= state.logs[state.head].length + 1;
            state.logs[state.head++] = null; // Release pruned strings immediately.
        }
        if (state.head > 2048) { state.logs = state.logs.slice(state.head); state.head = 0; }
        state.logs.push(entry);
        state.length += size;
        queueRender();
    }
    const info = message => log(message, "INFO");
    const warn = message => log(message, "WARN");
    const error = message => log(message, "ERROR");
    function clear() {
        state.logs.length = 0;
        state.head = 0;
        state.length = 0;
        renderLogs();
    }
    function queueRender() {
        if (!state.logArea || !state.root || state.root.hidden || state.panelMode !== "logs") return;
        if (state.renderPending) return;
        state.renderPending = true;
        scheduleFrame(() => { state.renderPending = false; renderLogs(); });
    }
    function renderLogs() {
        if (state.destroyed || !state.root || state.root.hidden || !state.logArea || !state.logArea.isConnected || state.panelMode !== "logs") return;
        const subset = [];
        let chars = 0;
        for (let i = state.logs.length - 1; i >= state.head && subset.length < LIMITS.renderEntries; i--) {
            if (chars + state.logs[i].length + 1 > LIMITS.renderChars) break;
            subset.unshift(state.logs[i]); chars += state.logs[i].length + 1;
        }
        const skipped = state.logs.length - state.head - subset.length;
        state.logArea.textContent = (skipped ? `[${skipped} earlier entries retained for copying]\n` : "") + subset.join("\n");
        state.logArea.scrollTop = state.logArea.scrollHeight;
    }

    /* ---------- Clipboard (Tampermonkey, TornPDA, browser) ---------- */
    function copyFallback(text) {
        if (!document.body) return false;
        const input = document.createElement("textarea");
        const previousFocus = document.activeElement;
        const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
        const ranges = [];
        if (selection) for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i).cloneRange());
        let caret = null;
        try { if (previousFocus && typeof previousFocus.selectionStart === "number") caret = [previousFocus.selectionStart, previousFocus.selectionEnd, previousFocus.selectionDirection]; } catch (_) {}
        markUI(input);
        input.value = text;
        input.readOnly = true;
        input.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;z-index:-1";
        try {
            document.body.appendChild(input);
            input.focus();
            input.select();
            input.setSelectionRange(0, text.length);
            return Boolean(document.execCommand("copy"));
        } catch (_) { return false; }
        finally {
            input.remove();
            try { if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
                if (caret) previousFocus.setSelectionRange(...caret);
                else if (selection) { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)); } } catch (_) { /* Non-focusable element. */ }
        }
    }
    async function writeClipboard(text) {
        try {
            if (typeof GM_setClipboard === "function") {
                if (await Promise.resolve(GM_setClipboard(text, "text")) !== false) return true;
            }
        } catch (_) { /* Try modern manager. */ }
        try {
            if (typeof GM !== "undefined" && typeof GM.setClipboard === "function") {
                if (await GM.setClipboard(text, "text") !== false) return true;
            }
        } catch (_) { /* Try browser APIs. */ }
        try {
            if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch (_) { /* Restricted WebView. */ }
        return copyFallback(text);
    }
    function showCopyResult(button, result) {
        if (state.destroyed || !button || !button.isConnected) return;
        let saved = state.statuses.get(button);
        if (saved) clearTimeout(saved.timer);
        else saved = { nodes: Array.from(button.childNodes), timer: null };
        button.textContent = result;
        // This timer is only UI feedback, never element discovery or polling.
        saved.timer = setTimeout(() => {
            button.replaceChildren(...saved.nodes);
            state.statuses.delete(button);
        }, 1300);
        state.statuses.set(button, saved);
    }
    async function copy(button = null) {
        if (!active()) return false;
        const text = state.logs.slice(state.head).join("\n");
        if (!text) { showCopyResult(button, "Empty"); return false; }
        const success = await writeClipboard(text);
        showCopyResult(button, success ? "Copied!" : "Failed");
        if (!success) warn("Clipboard unavailable. Open debugger to select and copy manually.");
        return success;
    }

    /* ---------- Safe DOM descriptions ---------- */
    function isElement(node) { return Boolean(node && node.nodeType === 1 && node.tagName); }
    function tag(node) { return isElement(node) ? redact(node.tagName.toLowerCase()) : "(none)"; }
    function safeToken(name) {
        return /^[\w-]+$/.test(name) && !SENSITIVE.test(name) && redact(name) === name;
    }
    function firstChildren(element) {
        const list = [];
        for (let child = element.firstElementChild; child && list.length < LIMITS.children; child = child.nextElementSibling) {
            if (!isOurUI(child)) list.push(child);
        }
        return list;
    }
    function describe(node) {
        if (!isElement(node) || isOurUI(node)) return "(none)";
        let text = tag(node);
        const nodeId = node.getAttribute("id");
        if (nodeId && safeToken(nodeId)) text += `#${trim(redact(nodeId), 50)}`;
        const classes = Array.from(node.classList || []).filter(name => safeToken(name)).slice(0, 3);
        if (classes.length) text += "." + classes.map(name => trim(redact(name), 48)).join(".");
        return trim(text, 180);
    }
    function selectorSegment(node) {
        if (!isElement(node)) return "";
        const nodeId = node.getAttribute("id");
        if (nodeId && /^[A-Za-z_][\w-]{0,60}$/.test(nodeId) && safeToken(nodeId)) {
            return `#${nodeId}`;
        }
        let part = tag(node);
        const classNames = Array.from(node.classList || [])
            .filter(name => /^[A-Za-z_][\w-]{0,45}$/.test(name) && safeToken(name))
            .slice(0, 2);
        part += classNames.map(name => `.${name}`).join("");
        if (node.parentElement) {
            const same = Array.from(node.parentElement.children).filter(sibling => sibling.tagName === node.tagName);
            if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
        }
        return part;
    }
    function makeSelector(element) {
        const segments = [];
        let current = element;
        for (let step = 0; step < LIMITS.parents && isElement(current); step++) {
            const segment = selectorSegment(current);
            segments.unshift(segment);
            if (segment.startsWith("#")) break;
            current = current.parentElement;
        }
        const selector = segments.join(" > ");
        if (selector.length > 500) return "(selector exceeds safe length)";
        if (redact(selector) !== selector) return "(selector omitted: possible credential)";
        return selector;
    }
    function safeAttributeText(element) {
        const result = [];
        if (!isElement(element)) return "";
        for (const attr of Array.from(element.attributes || [])) {
            if (!SAFE_ATTRIBUTES.has(attr.name) || SENSITIVE.test(attr.name)) continue;
            if (!attr.value.split(/\s+/).every(safeToken)) continue;
            if (attr.name !== "class" && /\s/.test(attr.value)) continue;
            result.push(`${attr.name}="${escapeHTML(trim(redact(attr.value), 90))}"`);
            if (result.length >= 8) break;
        }
        return result.length ? ` ${result.join(" ")}` : "";
    }
    function escapeHTML(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        })[character]);
    }
    function structuralHTML(element) {
        let budget = LIMITS.nodes;
        const skip = /^(script|style|noscript|template|iframe|object|embed)$/i;
        function recurse(node, depth) {
            if (!isElement(node) || budget-- <= 0) return "";
            const name = tag(node);
            const open = `<${name}${safeAttributeText(node)}>`;
            if (skip.test(name)) return `${open}[contents omitted]</${name}>`;
            if (depth >= 2) return `${open}[descendants omitted]</${name}>`;
            const kids = firstChildren(node);
            const nested = kids.map(child => recurse(child, depth + 1)).join("\n");
            const note = node.children.length > LIMITS.children ? "\n[additional children omitted]" : "";
            return `${open}${nested ? `\n${nested}${note}\n` : "[text omitted]"}</${name}>`;
        }
        return trim(recurse(element, 0), LIMITS.html);
    }
    function reactRootHint(element) {
        let node = element;
        for (let i = 0; i < LIMITS.parents && isElement(node); i++, node = node.parentElement) {
            const candidateId = node.getAttribute("id") || "";
            if (/^(?:react-root|root|__next)$/i.test(candidateId) || node.hasAttribute("data-reactroot")) {
                return `${describe(node)} (heuristic only)`;
            }
        }
        return "Not detected (does not rule out React)";
    }
    function getInspectionReport() {
        const element = state.selected;
        if (!active() || !isElement(element) || !element.isConnected) return "No element selected.";
        const ancestors = [];
        let ancestor = element.parentElement;
        for (let i = 0; i < LIMITS.parents && isElement(ancestor); i++, ancestor = ancestor.parentElement) {
            ancestors.push(`  ${i + 1}. ${describe(ancestor)}`);
        }
        const children = firstChildren(element)
            .map((child, index) => `  ${index + 1}. ${describe(child)}`);
        const page = typeof location !== "undefined" && location.hostname === "www.torn.com"
            ? "www.torn.com" : "(origin omitted)";
        return trim([
            `DOM INSPECTION | ${redact(namespace)}`,
            `Time: ${new Date().toISOString()}`,
            `Page (path and query omitted): ${redact(page)}`,
            `Selected: ${describe(element)}`,
            `Connected: ${element.isConnected}`,
            `Selector (best effort): ${makeSelector(element)}`,
            `React container hint: ${reactRootHint(element)}`,
            `Parent chain:\n${ancestors.join("\n") || "  (none)"}`,
            `Immediate children (${element.children.length}):\n${children.join("\n") || "  (none)"}`,
            `Sibling context: previous=${describe(element.previousElementSibling)}, next=${describe(element.nextElementSibling)}`,
            `Structural preview (text nodes, form values, URLs and scripts omitted; review attributes before sharing):\n${structuralHTML(element)}`,
            `Recent observed mutations (${state.changeLog.length}):\n${state.changeLog.join("\n") || "  (none)"}`
        ].join("\n\n"), LIMITS.report);
    }

    /* ---------- On-demand DOM selection and mutation watch ---------- */
    function active() {
        return !state.destroyed && typeof document !== "undefined" && !document.hidden &&
            (typeof document.hasFocus !== "function" || document.hasFocus());
    }
    function markUI(node) { node.setAttribute("data-tw-debug-ui", ""); }
    function isOurUI(node) {
        return Boolean(isElement(node) && ((node.closest && node.closest("[data-tw-debug-ui]")) ||
            (state.root && state.root.contains(node)) || node === state.highlight));
    }
    function leavePage() {
        if (state.selected || state.picking || state.panelMode === "inspect") stopInspection();
    }
    function onVisibility() { if (!active()) leavePage(); }
    function ensureHighlight() {
        if (state.destroyed || !state.selected || !state.root || state.root.hidden || state.panelMode !== "inspect") return null;
        if (state.highlight && state.highlight.isConnected) return state.highlight;
        if (!document.body) return null;
        const node = document.createElement("div");
        markUI(node);
        node.setAttribute("aria-hidden", "true");
        node.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #00dbff;box-shadow:0 0 0 1px #001e28;box-sizing:border-box;display:none";
        document.body.appendChild(node);
        state.highlight = node;
        return node;
    }
    function updateHighlight() {
        if (!active()) return;
        const marker = ensureHighlight();
        if (!marker) return;
        const node = state.selected;
        if (!isElement(node) || !node.isConnected || !state.root || state.root.hidden || state.panelMode !== "inspect") {
            marker.style.display = "none";
            return;
        }
        const rect = node.getBoundingClientRect();
        marker.style.display = "block";
        marker.style.top = `${rect.top}px`;
        marker.style.left = `${rect.left}px`;
        marker.style.width = `${rect.width}px`;
        marker.style.height = `${rect.height}px`;
    }
    function onViewportChanged() {
        if (state.destroyed || !state.selected || state.highlightPending || state.panelMode !== "inspect") return;
        state.highlightPending = true;
        scheduleFrame(() => {
            state.highlightPending = false;
            updateHighlight();
        });
    }
    function setViewportListeners(enable) {
        if (typeof window === "undefined" || enable === state.viewportListeners) return;
        state.viewportListeners = enable;
        const method = enable ? "addEventListener" : "removeEventListener";
        window[method]("blur", leavePage);
        window[method]("pagehide", leavePage);
        document[method]("visibilitychange", onVisibility);
        window[method]("scroll", onViewportChanged, true);
        window[method]("resize", onViewportChanged);
    }
    function removeHighlight() {
        if (state.highlight) { state.highlight.remove(); state.highlight = null; }
    }
    function updateInspector() {
        if (!state.inspectorText || !active() || state.panelMode !== "inspect") return;
        state.inspectorText.textContent = state.selected ? trim([
            `Selected: ${describe(state.selected)}`,
            `Parent: ${describe(state.selected.parentElement)}`,
            `Children: ${state.selected.children.length}`,
            `Selector: ${makeSelector(state.selected)}`,
            `Connected: ${state.selected.isConnected}`,
            `Watch: ${state.watching ? "ON" : "OFF"} | Changes: ${state.changeLog.length}`
        ].join("\n"), 1100) : "Tap Pick, then tap a Torn page element.\nNo page data is collected until inspection is used.";
        if (state.statusBar) state.statusBar.textContent = state.picking ? "PICK MODE: tap a page element or press Esc" : "Inspector idle";
        updateHighlight();
    }
    function suppressPickAction(event) {
        if (isOurUI(event.target)) return;
        event.stopImmediatePropagation();
        // Preserve the browser synthetic click needed for tap selection.
    }
    function onPickClick(event) {
        if (isOurUI(event.target)) return;
        // Capture before Torn/React click handlers so selecting a link does not navigate.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (isElement(event.target)) inspectElement(event.target);
        stopPicker();
    }
    function onPickKey(event) {
        if (event.key === "Escape") {
            event.stopImmediatePropagation();
            event.preventDefault();
            stopPicker();
            updateInspector();
        }
    }
    function startPicker() {
        if (!active() || !state.root || !state.root.isConnected || state.root.hidden || state.picking) return;
        state.picking = true;
        document.addEventListener("click", onPickClick, true);
        ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup"].forEach(type => document.addEventListener(type, suppressPickAction, { capture: true, passive: false }));
        document.addEventListener("keydown", onPickKey, true);
        updateInspector();
    }
    function stopPicker() {
        if (!state.picking) return;
        state.picking = false;
        document.removeEventListener("click", onPickClick, true);
        ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup"].forEach(type => document.removeEventListener(type, suppressPickAction, true));
        document.removeEventListener("keydown", onPickKey, true);
        updateInspector();
    }
    function stopWatch() {
        if (state.observer) state.observer.disconnect();
        state.observer = null;
        state.watching = false;
        state.pendingMutations = 0;
        updateInspector();
    }
    function handleMutations(mutations) {
        if (!active()) { leavePage(); return; }
        if (!state.watching || !state.selected) return;
        const stamp = new Date().toISOString();
        let changed = 0;
        for (const mutation of mutations) {
            if (changed >= 8) break;
            if (isOurUI(mutation.target)) continue;
            if (mutation.type === "childList" &&
                Array.prototype.every.call(mutation.addedNodes, isOurUI) &&
                Array.prototype.every.call(mutation.removedNodes, isOurUI)) continue;
            const detail = mutation.type === "characterData" ? "text node changed (content omitted)" : mutation.type === "attributes"
                ? `attribute ${mutation.attributeName} on ${describe(mutation.target)}`
                : `childList (+${mutation.addedNodes.length}/-${mutation.removedNodes.length}) on ${describe(mutation.target)}`;
            state.changeLog.push(`[${stamp}] ${detail}`);
            changed++;
        }
        while (state.changeLog.length > LIMITS.mutations) state.changeLog.shift();
        if (changed) {
            state.pendingMutations += changed;
            if (!state.mutationLogPending) {
                state.mutationLogPending = true;
                scheduleFrame(() => {
                    state.mutationLogPending = false;
                    const count = state.pendingMutations;
                    state.pendingMutations = 0;
                    if (!active()) { leavePage(); return; }
                    if (count && state.watching) updateInspector();
                    if (count && state.watching) log(`DOM watch: ${count} sampled change(s) near ${describe(state.selected)}`, "DEBUG");
                });
            }
        }
        checkSelection();
    }
    function parentOf(node) {
        return node.parentNode || (node.nodeType === 11 ? node.host : null);
    }
    function checkSelection() {
        if (!state.selected) return;
        if (!active()) { leavePage(); return; }
        if (!state.selected.isConnected || isOurUI(state.selected)) {
            warn("DOM selection detached or replaced. Pick again.");
            stopInspection();
        } else if (state.ancestors.some((node, i) => node !==
            parentOf(i ? state.ancestors[i - 1] : state.selected))) {
            observeParents();
        }
    }
    function observeParents() {
        if (state.parentObserver) state.parentObserver.disconnect();
        state.ancestors = [];
        if (!state.selected || typeof MutationObserver === "undefined") return;
        state.parentObserver = new MutationObserver(records => {
            if (state.watching) handleMutations(records);
            else checkSelection();
        });
        for (let node = state.selected.parentNode; node; node = parentOf(node)) {
            state.ancestors.push(node);
            state.parentObserver.observe(node, { childList: true });
        }
    }
    function watchElement(element = state.selected) {
        if (!active() || !isElement(element) || isOurUI(element) || !element.isConnected || element === document.documentElement || element === document.body) {
            warn("DOM watch requires a specific element, not the document root/body.");
            return false;
        }
        if (typeof MutationObserver === "undefined") {
            warn("MutationObserver is unavailable in this WebView.");
            return false;
        }
        stopWatch();
        if (element !== state.selected && !inspectElement(element)) return false;
        state.changeLog.length = 0;
        // Observe the chosen subtree and direct child lists along its ancestor chain.
        state.observer = new MutationObserver(handleMutations);
        state.observer.observe(element, {
            attributes: true, childList: true, characterData: true, subtree: true,
            attributeFilter: ["class", "id", "role", "aria-expanded", "hidden", "disabled", "data-state"]
        });
        state.watching = true;
        info(`DOM watch enabled: ${describe(element)}`);
        updateInspector();
        return true;
    }
    function moveSelection(direction) {
        const selected = state.selected;
        if (!isElement(selected)) return;
        const next = direction === "parent" ? selected.parentElement : selected.firstElementChild;
        if (next && next !== document.body && next !== document.documentElement) inspectElement(next);
    }
    function inspectElement(element) {
        if (!active() || !isElement(element) || !element.isConnected || (element.ownerDocument && element.ownerDocument !== document) || isOurUI(element) || !ensureUI()) return false;
        if (state.watching && state.selected !== element) stopWatch();
        state.selected = element;
        observeParents();
        if (state.resizeObserver) state.resizeObserver.disconnect();
        if (typeof ResizeObserver === "function") {
            state.resizeObserver = new ResizeObserver(onViewportChanged);
            state.resizeObserver.observe(element);
        }
        state.changeLog.length = 0;
        showPanel("inspect");
        info(`DOM selected: ${describe(element)} | ${makeSelector(element)}`);
        return true;
    }
    function inspect() {
        if (!active() || !showPanel("inspect")) return false;
        startPicker();
        return true;
    }
    function stopInspection() {
        stopPicker();
        stopWatch();
        state.selected = null;
        if (state.parentObserver) state.parentObserver.disconnect();
        state.parentObserver = null;
        state.ancestors = [];
        if (state.resizeObserver) state.resizeObserver.disconnect();
        state.resizeObserver = null;
        state.changeLog.length = 0;
        removeHighlight();
        setViewportListeners(false);
        if (!state.destroyed && state.root && state.root.isConnected && !state.root.hidden) showPanel("logs");
        state.panelMode = "logs";
        if (state.inspectorText) state.inspectorText.textContent = "";
    }
    async function copyInspection(button = null) {
        if (state.destroyed) return false;
        if (!active() || !state.selected || !state.selected.isConnected) { showCopyResult(button, "No selection"); return false; }
        const result = await writeClipboard(getInspectionReport());
        showCopyResult(button, result ? "Copied!" : "Failed");
        return result;
    }

    /* ---------- Compact UI, created on first use ---------- */
    function createButton(text, label, handler) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.title = label;
        button.setAttribute("aria-label", label);
        button.className = `${id}-btn`;
        button.addEventListener("click", handler);
        state.controls.set(button, handler);
        return button;
    }
    function ensureStyles() {
        if (state.destroyed) return;
        if (state.style && state.style.isConnected) return;
        if (!document.head && !document.body) return;
        const style = document.createElement("style");
        markUI(style);
        style.id = `${id}-styles`;
        style.textContent = `
          @keyframes ${id}-reset {from{opacity:.7}to{opacity:1}}
          .${id}-flash{animation:${id}-reset 1.3s ease 1}
          #${id}{position:fixed;right:12px;bottom:12px;width:min(430px,calc(100vw - 24px));
            height:320px;max-height:70vh;display:flex;flex-direction:column;gap:8px;padding:10px;
            background:#191919;color:#e2ffe7;border:1px solid #46db85;border-radius:8px;
            box-shadow:0 6px 25px #0009;box-sizing:border-box;font:12px/1.45 monospace;
            z-index:2147483647;touch-action:manipulation}
          #${id}[hidden],#${id} [hidden]{display:none!important}
          #${id} button{font:11px/1.2 sans-serif;min-height:30px;cursor:pointer}
          #${id} .${id}-btn{border:1px solid #616161;border-radius:4px;background:#292929;
            color:#fff;padding:6px;touch-action:manipulation}
          #${id} .${id}-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
          #${id} .${id}-title{font-weight:bold;flex:1 1 120px;min-width:0;overflow:hidden;text-overflow:ellipsis}
          #${id} .${id}-body{flex:1;min-height:0;overflow:auto;white-space:pre-wrap;
            overflow-wrap:anywhere;user-select:text}
          #${id} .${id}-actions{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:5px}
          #${id} .${id}-status{font-size:11px;color:#ace3fc}
          #${id} button:focus-visible{outline:2px solid #91dfff;outline-offset:2px}
          @media(max-width:480px){#${id}{right:8px;bottom:8px;width:calc(100vw - 16px);
            height:290px;font-size:11px}}
          @media(prefers-reduced-motion:reduce){.${id}-flash{animation:none}}
        `;
        (document.head || document.body).appendChild(style);
        state.style = style;
    }
    function ensureUI() {
        if (state.destroyed || typeof document === "undefined") return false;
        if (state.root && state.root.isConnected && state.observedBody === document.body) { ensureStyles(); return true; }
        if (state.root && !state.uiObserver && state.root.isConnected) { ensureStyles(); return true; }
        if (state.root) releasePanel();
        if (!document.body) return false;
        ensureStyles();
        const root = document.createElement("section");
        markUI(root);
        root.id = id;
        root.hidden = true;
        root.setAttribute("aria-label", `Debug console: ${namespace}`);
        const toolbar = document.createElement("div");
        toolbar.className = `${id}-toolbar`;
        const title = document.createElement("span");
        title.className = `${id}-title`;
        title.textContent = `🪲 ${namespace}`;
        toolbar.append(title,
            createButton("Copy", "Copy logs", function () { void copy(this); }),
            createButton("Clear", "Clear logs", clear),
            createButton("🔍", "Inspect Torn DOM element", inspect),
            createButton("Hide", "Hide debugger", () => toggleView()));
        const logArea = document.createElement("pre");
        logArea.className = `${id}-body`;
        logArea.style.margin = "0";
        const inspector = document.createElement("div");
        inspector.className = `${id}-body`;
        inspector.hidden = true;
        const actions = document.createElement("div");
        actions.className = `${id}-actions`;
        actions.append(
            createButton("Pick", "Pick element by tapping it", startPicker),
            createButton("↑ Parent", "Inspect parent element", () => moveSelection("parent")),
            createButton("↓ Child", "Inspect first child element", () => moveSelection("child")),
            createButton("Watch", "Watch selected element for DOM mutations", () => { watchElement(); }),
            createButton("Stop watch", "Stop recording changes", stopWatch),
            createButton("Copy DOM", "Copy sanitized DOM report", function () { void copyInspection(this); }),
            createButton("Exit", "Close inspector", stopInspection));
        const status = document.createElement("div");
        status.className = `${id}-status`;
        const details = document.createElement("pre");
        details.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;margin:5px 0;font:inherit";
        inspector.append(actions, status, details);
        root.append(toolbar, logArea, inspector);
        document.body.appendChild(root);
        Object.assign(state, { root, logArea, inspector, inspectorText: details, statusBar: status });
        attachUIObserver();
        return true;
    }
    function releasePanel() {
        if (state.uiObserver) state.uiObserver.disconnect();
        state.uiObserver = state.observedBody = null;
        for (const [button, handler] of state.controls) {
            button.removeEventListener("click", handler);
            const saved = state.statuses.get(button);
            if (saved) {
                clearTimeout(saved.timer);
                button.replaceChildren(...saved.nodes);
                state.statuses.delete(button);
            }
        }
        state.controls.clear();
        stopInspection();
        if (state.root) state.root.remove();
        state.root = state.logArea = state.inspector = state.inspectorText = state.statusBar = null;
    }
    function attachUIObserver() {
        if (typeof MutationObserver === "undefined" || !document.body) return;
        if (state.uiObserver) state.uiObserver.disconnect();
        // Only direct children of body, not the constantly changing React subtree.
        state.uiObserver = new MutationObserver(() => {
            if (state.root && (!state.root.isConnected || state.observedBody !== document.body)) {
                releasePanel();
            }
        });
        state.uiObserver.observe(document.body, { childList: true });
        if (document.documentElement) state.uiObserver.observe(document.documentElement, { childList: true });
        state.observedBody = document.body;
    }
    function showPanel(panel) {
        if (!ensureUI()) return false;
        state.root.hidden = false;
        state.panelMode = panel;
        setViewportListeners(panel === "inspect");
        state.logArea.hidden = panel !== "logs";
        state.inspector.hidden = panel !== "inspect";
        if (panel === "logs") renderLogs();
        else updateInspector();
        return true;
    }
    function toggleView() {
        if (!ensureUI()) return false;
        if (!state.root.hidden) {
            // A hidden debugger must not keep an active DOM picker or watch.
            stopInspection();
            state.root.hidden = true;
            return false;
        }
        showPanel("logs");
        return true;
    }

    function destroy() {
        if (state.destroyed) return;
        state.destroyed = true;
        releasePanel();

        for (const handle of state.frames) {
            if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
        }
        state.frames.clear();
        for (const [button, saved] of state.statuses) {
            clearTimeout(saved.timer);
            button.replaceChildren(...saved.nodes);
        }
        state.statuses.clear();
        if (state.style) state.style.remove();
        removeHighlight();
        state.root = state.logArea = state.inspector = state.inspectorText = state.statusBar = state.style = null;
        clear();
    }

    return Object.freeze({
        log, info, warn, error, copy, clear, toggleView,
        inspect, inspectElement, watchElement, stopInspection,
        getInspectionReport, copyInspection, destroy
    });
}


})(typeof GM_info !== "undefined" && GM_info && GM_info.script && typeof GM_info.script.name === "string" ? GM_info : {script: {name: "Torn ScriptLink"}, scriptHandler: "Unknown"});

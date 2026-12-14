// ==UserScript==
// @name         Torn ScriptLink
// @namespace    https://github.com/ShavedW00kie/
// @version      1.0.6
// @description  Coordinate Torn script lists, faction packages and device status through Google Sheets, with sanitized JSON backups.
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
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @grant        GM.setClipboard
// @connect      script.google.com
// @connect      script.googleusercontent.com
// ==/UserScript==


(function (GM_info) {
    "use strict";
if (window.top!==window.self || !/^https:\/\/(www\.)?torn\.com$/.test(location.origin) || !(true)) return;
    if (window.top !== window.self) return;
/* Torn ScriptLink shared validation, import, export and merge logic. BSD-3-Clause. */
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
        let s = decode(typeof value === "string" ? value : "").slice(0, 20000);
        for (const secret of secrets) if (typeof secret === "string" && secret.length >= 8) s = s.split(secret).join("[REDACTED]");
        s = s.replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, "[REDACTED]")
            .replace(/\b(?:api[_ -]?key|customApiKey|access[_ -]?token|refresh[_ -]?token|write[_ -]?token|token|secret|password|authorization|cookie)\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "[REDACTED]")
            .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|slk_[a-f0-9]{64}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[REDACTED]")
            .replace(/\b[A-Za-z0-9]{16}\b/g, "[REDACTED]");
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
            if (!r || !/^sl-[a-f0-9]{32}$/.test(r.id || "") || seen.has(r.id)) throw new Error("Invalid device status identity.");
            seen.add(r.id);
            return { id: r.id, status: statuses.includes(r.status) ? r.status : "Unknown", version: scrub(r.version, 40, secrets), checkedAt: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(r.checkedAt || "") ? r.checkedAt.slice(0, 30) : "" };
        }).sort((a, b) => a.id.localeCompare(b.id));
    }
    function meta(source) {
        const block = String(source || "").slice(0, 100000).match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/);
        if (!block) return null;
        const result = Object.create(null);
        for (const line of block[1].split(/\r?\n/)) {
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
        for (const r of list) if (!result.some(x => identityEqual(x, r))) result.push(r);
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


    const Core = createScriptLinkCore();
    const APP_VERSION = "1.0.6";
    const MyDebug = initializeModularDebugger(GM_info.script.name);
/* W00kie Command Deck 1.0.0 | Client 1.0.0 | Debugger 1.0.5 | Donation UI 1.4 (inline tip) | API Master Codex 1.0.1 | Usage Guide 1.0.1 | OpenAPI 6.24.1 */
/* Local lifecycle for the host. Only public capabilities cross the DOM. */
let wd=null, wdShared=false, wdSlot=null, wdTip=null;
function wdLocal(target) {
    if (target) wdSlot = target;
    if (wdShared || !wdSlot) {wdTip?.remove();return;}
    if (!wdTip) wdTip = deckSupport('link');
    if (wdTip.parentNode!==wdSlot) wdSlot.append(wdTip);
    return wdTip;
}
function wdJoin(render, info, change) {
    if(wd){wd.refresh();return;}
    wd=createDeckClient('link', MyDebug, render, joined=>{
        wdShared=joined;wdLocal();change?.(joined);
    },info);
}
function wdRemove(){
    wd?.destroy();wd=null;wdShared=false;wdTip?.remove();wdSlot=null;
}
function wdReport(ok) {
    if(!wd?.mounted)return;
    const msg=document.querySelector('#wdc-host .wdc-status');
    if(msg){msg.textContent=ok?'Settings saved':'Could not save. Check storage.';msg.classList.toggle('wdc-warn',!ok);}
}
function wdActive(){
    return !document.hidden && (typeof document.hasFocus!=='function'||document.hasFocus());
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
// Local entry. Never populate a DOM input with a stored credential.
const wdSecrets = new WeakMap();
function wdProtect(input,label='API key') {
    if(!input || wdSecrets.has(input)) return;
    input.value='';
    const shell=document.createElement('span');
    shell.style.cssText="display:inline-block;max-width:100%;min-width:120px;flex:1";
    const root=shell.attachShadow({mode:'closed'});
    const secret=document.createElement('input');
    secret.type='password';secret.autocomplete='off';secret.spellcheck=false;
    secret.placeholder=input.placeholder||label;
    secret.setAttribute('aria-label',label);
    if(input.maxLength>0)secret.maxLength=input.maxLength;
    secret.style.cssText='box-sizing:border-box;display:block;width:100%;min-height:38px;padding:7px;border:1px solid #548496;border-radius:5px;background:#0d1923;color:white;font:16px system-ui';
    for(const event of ['input','beforeinput','change','keydown','keyup','keypress','paste','copy','cut','compositionupdate','drop'])
        secret.addEventListener(event,e=>e.stopPropagation());
    input.hidden=true;input.style.setProperty('display','none','important');input.after(shell);
    root.append(secret);wdSecrets.set(input,secret);

}
function wdField(input) {
    const secret=wdSecrets.get(input);
    if(!secret)throw new Error('Protected entry unavailable. Reopen settings.');
    return secret;
}
function wdPrivateStore(){
    return typeof PDA_storage==='undefined' && typeof PDA_httpGet!=='function' && !window.flutter_inappwebview &&
        typeof GM_info!=='undefined' && /^(Tampermonkey|Violentmonkey|Greasemonkey)$/i.test(GM_info?.scriptHandler||'');
}

    const CACHE_KEY = "torn-scriptlink:data:v1", CONFIG_KEY = "torn-scriptlink:connection:v1";
    const isPDA = typeof PDA_httpPost === "function" || /pda/i.test(GM_info.scriptHandler || "");
    const nativeStorage = typeof PDA_storage !== "undefined" && typeof PDA_storage.get === "function" ? PDA_storage : null;
    const gmRead = typeof GM_getValue === "function" ? (k, d) => Promise.resolve(GM_getValue(k, d)) : typeof GM !== "undefined" && typeof GM.getValue === "function" ? (k, d) => GM.getValue(k, d) : null;
    const gmWrite = typeof GM_setValue === "function" ? (k, v) => Promise.resolve(GM_setValue(k, v)) : typeof GM !== "undefined" && typeof GM.setValue === "function" ? (k, v) => GM.setValue(k, v) : null;
    const privateStore = !!(gmRead && gmWrite && !isPDA && !nativeStorage && wdPrivateStore());
    const localAdapter = {
        async get(key, fallback) {
            if (nativeStorage) return nativeStorage.get(key, fallback);
            if (gmRead && gmWrite) return gmRead(key, fallback);
            try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch (_) { return fallback; }
        },
        async set(key, value) {
            if (nativeStorage) return nativeStorage.set(key, value);
            if (gmRead && gmWrite) return gmWrite(key, value);
            localStorage.setItem(key, JSON.stringify(value));
        }
    };
    const blank = () => ({format: 1, scripts: [], baseScripts: [], states: [], baseStates: [], revision: 0, catalog: [], devices: [], conflicts: [], bound: "", lastSync: "", deviceId: ""});
    let data = blank(), config = {endpoint: "", credential: "", auto: true}, root, panel, listArea, settingsArea, messageArea, nav, stats, support, searchInput, statusSelect;
    let view = "All", search = "", packageFilter = "", statusFilter = "All statuses", showSettings = false, busy = false, syncTimer, retryAt = 0, failures = 0, pendingImport = [], editOriginal = null;
    let localQueue = Promise.resolve(), actionIdle = Promise.resolve();
    const lockLocal = task => {
        const run = () => navigator.locks && navigator.locks.request ? navigator.locks.request("torn-scriptlink-v1", task) : task();
        const job = localQueue.then(run); localQueue = job.catch(() => {}); return job;
    };
    function normalizeCache(raw) {
        if (!raw || raw.format !== 1) return blank();
        return {...blank(), scripts: Core.records(raw.scripts || []), baseScripts: Core.records(raw.baseScripts || []), states: Core.deviceStates(raw.states || []), baseStates: Core.deviceStates(raw.baseStates || []),
            revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0, catalog: cleanCatalog(raw.catalog || []), devices: cleanDevices(raw.devices || []),
            conflicts: Array.isArray(raw.conflicts) ? raw.conflicts.slice(0, 600) : [], bound: typeof raw.bound === "string" ? raw.bound : "", lastSync: Core.scrub(raw.lastSync, 40), deviceId: typeof raw.deviceId === "string" ? raw.deviceId : ""};
    }
    function cleanCatalog(raw) {
        if (!Array.isArray(raw) || raw.length > 300) throw new Error("Invalid faction catalog.");
        return raw.map(r => ({...Core.record(r, [config.credential]), supported: r.supported === true, packages: Core.scrub(r.packages, 180, [config.credential]), reviewedAt: Core.scrub(r.reviewedAt, 60)}));
    }
    function cleanDevices(raw) {
        if (!Array.isArray(raw) || raw.length > 10) throw new Error("Invalid device list.");
        return raw.map(d => ({id: String(d.id || "").slice(0, 80), label: Core.scrub(d.label, 80), platform: Core.platforms.includes(d.platform) ? d.platform : "Unknown", states: Core.deviceStates(d.states || [])}));
    }
    async function persist() { await localAdapter.set(CACHE_KEY, data); }
    async function reload() { data = normalizeCache(await localAdapter.get(CACHE_KEY, blank())); }
    async function change(mutator) {
        await lockLocal(async () => { await reload(); mutator(); data.scripts = Core.records(data.scripts, [config.credential]); data.states = Core.deviceStates(data.states, [config.credential]); await persist(); });
        renderList(); scheduleSync();
    }
    function notify(text, error = false) {
        if(wd?.mounted){const s=document.querySelector('#wdc-host .wdc-status');if(s){s.textContent=error?'Check ScriptLink connection':Core.scrub(text,90,[config.credential]);s.classList.toggle('wdc-warn',error);}}
        if (messageArea) { messageArea.textContent = Core.scrub(text, 1000, [config.credential]); messageArea.classList.toggle("sl-error", error); }
    }
    async function action(fn) {
        if (busy) return;
        let release;
        actionIdle = new Promise(resolve => {release = resolve;});
        busy = true; setBusy();
        try { await fn(); } catch (e) { notify(e.message || "Action failed.", true); MyDebug.log({event: "Action failed", message: Core.scrub(e.message, 200, [config.credential])}, "ERROR"); }
        finally { busy = false; setBusy(); release(); }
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
        panel.querySelectorAll("button,input,select,textarea").forEach(node => { if (!node.classList.contains("sl-close")) node.disabled = busy; });
    }
    function endpoint(value) {
        const m = String(value || "").trim().match(/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/);
        if (!m) throw new Error("Use the deployed Google Apps Script URL ending in /exec, without query parameters.");
        return m[0];
    }
    function randomId() {
        if (!globalThis.crypto || !crypto.getRandomValues) throw new Error("This browser needs secure random-number support.");
        const bytes = new Uint8Array(16); crypto.getRandomValues(bytes); return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    }
    function request(payload) {
        const url = endpoint(config.endpoint), body = JSON.stringify({...payload, protocol: 1, credential: config.credential});
        return new Promise((resolve, reject) => {
            let done = false, redirects = 0;
            const finish = (error, response) => { if (done) return; done = true; clearTimeout(timer); if (error) reject(error); else resolve(response); };
            // A network deadline only. Never used to find elements.
            const timer = setTimeout(() => finish(new Error("Sync timed out. Your local list is retained; retry to check whether the server saved it.")), 35000);
            const onload = response => {
                if (done) return;
                if (response && [301, 302, 303].includes(response.status)) {
                    const match = String(response.responseHeaders || "").match(/^location:\s*(https:\/\/script\.googleusercontent\.com\/macros\/echo\?[^\r\n\s]+)\s*$/im);
                    if (!match || ++redirects > 2) return finish(new Error("Unexpected sync redirect. Check the deployment is accessible without a Google sign-in."));
                    // Apps Script's one-time response URL contains no client credential.
                    // PDA's native POST may return a 302 instead of following it.
                    // Fetch only the Google response with GET; never resend the POST body.
                    const redirected = match[1];
                    if (typeof PDA_httpGet === "function") Promise.resolve(PDA_httpGet(redirected, {})).then(onload, failure);
                    else {
                        const gmGet = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : typeof GM !== "undefined" && typeof GM.xmlHttpRequest === "function" ? GM.xmlHttpRequest.bind(GM) : null;
                        if (gmGet) {try {const request = gmGet({method: "GET", url: redirected, anonymous: true, timeout: 30000, onload, onerror: failure, ontimeout: failure}); if (request && typeof request.catch === "function") request.catch(failure);} catch (_) {failure();}}
                        else fetch(redirected, {credentials: "omit"}).then(async r => onload({status: r.status, responseText: await r.text()}), failure).catch(failure);
                    }
                    return;
                }
                if (!response || response.status < 200 || response.status >= 300) return finish(new Error("Sync HTTP request failed. Check the deployment and network."));
                try {
                    if (typeof response.responseText !== "string" || response.responseText.length > 1500000) throw new Error();
                    const parsed = JSON.parse(response.responseText);
                    if (!parsed || typeof parsed.ok !== "boolean") throw new Error();
                    finish(null, parsed);
                } catch (_) { finish(new Error("Expected ScriptLink JSON. Check deployment access is Anyone and both Google domains are allowed.")); }
            };
            const failure = () => finish(new Error("Cannot reach Sheets. Your local list is retained."));
            try {
                if (typeof PDA_httpPost === "function") {
                    Promise.resolve(PDA_httpPost(url, {"Content-Type": "text/plain;charset=utf-8"}, body)).then(onload, failure);
                } else {
                    const gmRequest = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : typeof GM !== "undefined" && typeof GM.xmlHttpRequest === "function" ? GM.xmlHttpRequest.bind(GM) : null;
                    if (gmRequest) {
                        const result = gmRequest({method: "POST", url, headers: {"Content-Type": "text/plain;charset=utf-8"}, data: body, timeout: 30000, anonymous: true, onload, onerror: failure, ontimeout: failure});
                        if (result && typeof result.catch === "function") result.catch(failure);
                    } else {
                        // Standard Web API fallback is attempted only when no manager bridge exists.
                        fetch(url, {method: "POST", headers: {"Content-Type": "text/plain;charset=utf-8"}, body, credentials: "omit", redirect: "follow"})
                            .then(async r => onload({status: r.status, responseText: await r.text()}), failure).catch(failure);
                    }
                }
            } catch (_) { failure(); }
        });
    }
    function responseData(remote) {
        if (remote.protocol !== 1 || !/^\d{1,10}$/.test(remote.memberId || "") || !remote.device || !/^d-[a-f0-9-]{36}$/.test(remote.device.id || "") || !Number.isSafeInteger(remote.revision) || remote.revision < 0) throw new Error("Invalid sync response.");
        const bound = config.endpoint + "|" + remote.memberId;
        if (data.bound && data.bound !== bound) throw new Error("This connection belongs to another profile. Export your list, then use Start separate profile in Settings before connecting it.");
        const devices = cleanDevices(remote.devices), current = devices.find(d => d.id === remote.device.id);
        return {scripts: Core.records(remote.scripts, [config.credential]), states: current ? current.states : [], devices, catalog: cleanCatalog(remote.catalog), bound, revision: remote.revision, deviceId: remote.device.id};
    }
    function adopt(remote, mergeLocal) {
        const r = responseData(remote);
        const sameDevice = !data.deviceId || data.deviceId === r.deviceId;
        const sm = mergeLocal ? Core.merge(data.baseScripts, data.scripts, r.scripts) : {merged: r.scripts, conflicts: []};
        const dm = mergeLocal && sameDevice ? Core.merge(data.baseStates, data.states, r.states) : {merged: r.states, conflicts: []};
        data = {...data, scripts: sm.merged, states: dm.merged.filter(s => sm.merged.some(r => r.id === s.id)), baseScripts: r.scripts, baseStates: r.states,
            bound: r.bound, revision: r.revision, devices: r.devices, catalog: r.catalog, deviceId: r.deviceId,
            conflicts: [...sm.conflicts.map(c => ({...c, kind: "script"})), ...dm.conflicts.map(c => ({...c, kind: "device"}))]};
    }
    function dirty() { return !Core.equal(data.scripts, data.baseScripts) || !Core.equal(data.states, data.baseStates); }
    async function sync() {
        if (!config.endpoint || !config.credential) { notify("Open Settings to connect this device to Sheets. JSON import and export also work offline."); return; }
        if (data.conflicts.length) { notify("Resolve the listed conflicts before syncing.", true); return; }
        await lockLocal(async () => {
            await reload();
            if (data.conflicts.length) throw new Error("Resolve the listed conflicts first.");
            notify("Syncing with Sheets..."); MyDebug.log({event: "Sync started", scripts: data.scripts.length});
            try {
                const remote = await request({action: "read"});
                if (!remote.ok) throw new Error("Sheets response: " + Core.scrub(remote.code, 80));
                adopt(remote, true); await persist();
                if (data.conflicts.length) { notify("Concurrent edits need your choice. Both versions are retained below.", true); renderList(); return; }
                let viewWarning = remote.memberViewWarning || "";
                if (dirty()) {
                    const result = await request({action: "save", baseRevision: data.revision, requestId: randomId(), scripts: Core.records(data.scripts, [config.credential]), deviceStates: Core.deviceStates(data.states, [config.credential])});
                    if (result.code === "CONFLICT") { adopt(result, true); await persist(); notify("Another device saved first. Review conflicts, then Sync now again.", true); renderList(); return; }
                    if (!result.ok) throw new Error("Sheets response: " + Core.scrub(result.code, 80));
                    adopt(result, false);
                    viewWarning = result.memberViewWarning || "";
                }
                data.lastSync = new Date().toISOString(); await persist(); failures = 0; retryAt = 0;
                const summary = data.scripts.length ? `Synced ${data.scripts.length} scripts with Sheets (revision ${data.revision}). Device installation status is manually confirmed.` : "Connected to Sheets. Your list is empty. Use Import to review a Tampermonkey JSON backup, TornPDA JSON export or extracted .user.js files, then confirm the import. Installed scripts are not detected automatically.";
                const warning = viewWarning ? " The member tab was not refreshed. Save a copy of any spreadsheet edits, then use ScriptLink > Open / refresh member tab." : "";
                notify(summary + warning);
                MyDebug.log({event: "Sync completed", revision: data.revision, scripts: data.scripts.length});
            } catch (e) { failures++; retryAt = Date.now() + Math.min(900000, 30000 * 2 ** Math.min(failures, 5)); await persist(); throw e; }
            finally { renderList(); }
        });
    }
    function scheduleSync() {
        clearTimeout(syncTimer);
        if (!config.auto || !config.endpoint || !config.credential || data.conflicts.length || document.hidden) return;
        // Coalesce network writes; this timer does not observe or wait for DOM elements.
        syncTimer = setTimeout(() => { if (!busy) void action(sync); }, Math.max(3000, retryAt - Date.now()));
    }
    function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
    function button(text, fn, title) { const node = el("button", text); node.type = "button"; if (title) {node.title = title; node.setAttribute("aria-label", title);} node.addEventListener("click", event => event.isTrusted && void action(fn)); return node; }
    function select(options, value, handler) {
        const node = el("select"); for (const option of options) { const item = el("option", option); item.value = option; node.append(item); } node.value = value;
        if (handler) node.addEventListener("change", () => void action(() => handler(node.value))); return node;
    }
    function link(url, text, title) { const a = el("a", text); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = title || text; a.setAttribute("aria-label", title || text); return a; }
    function field(label, input) { const box = el("label", undefined, "sl-field"); box.append(el("span", label), input); return box; }
    function textInput(value = "", placeholder = "") { const input = el("input"); input.value = value; input.placeholder = placeholder; return input; }
    function allRecords() {
        const result = data.scripts.map(r => ({...r, mine: true, faction: data.catalog.find(c => Core.identityEqual(r, c)) || null}));
        for (const c of data.catalog) if (!result.some(r => Core.identityEqual(r, c))) result.push({...Core.record(c), mine: false, faction: c});
        return result.sort((a, b) => a.name.localeCompare(b.name));
    }
    function filtered() {
        return allRecords().filter(r => {
            if (view === "My scripts" && !r.mine) return false;
            if (view === "Faction supported" && !r.faction?.supported) return false;
            if (view === "Packages" && (!packageFilter || !(r.faction?.packages || "").split(",").map(x => x.trim()).includes(packageFilter))) return false;
            if (Core.categories.includes(view) && r.category !== view) return false;
            const status = data.states.find(s => s.id === r.id)?.status || "Unknown";
            if (statusFilter !== "All statuses" && status !== statusFilter) return false;
            return !search || [r.name, r.tags, r.notes, r.category].join(" ").toLowerCase().includes(search);
        });
    }
    function renderList() {
        if (!listArea) return;
        nav.querySelectorAll("button").forEach(b => {const active = b.textContent === view; b.classList.toggle("sl-active", active); b.setAttribute("aria-pressed", String(active));});
        listArea.replaceChildren();
        stats.textContent = `${data.scripts.length} in your list · ${data.catalog.filter(c => c.supported).length} faction supported · ${dirty() ? "Changes pending" : "No pending changes"}${data.lastSync ? " · Last sync " + new Date(data.lastSync).toLocaleString() : ""}`;
        if (data.conflicts.length) renderConflicts();
        if (view === "Packages") {
            const names = [...new Set(data.catalog.flatMap(c => (c.packages || "").split(",").map(x => x.trim()).filter(Boolean)))].sort();
            if (!names.includes(packageFilter)) packageFilter = names[0] || "";
            if (names.length) listArea.append(field("Faction package", select(names, packageFilter, v => {packageFilter = v; renderList();})), button("Add package to my list", () => addMany(filtered())));
            else listArea.append(el("p", "No packages yet. The owner can enter comma-separated package names in Catalog column K."));
        }
        const rows = filtered();
        if (!rows.length) listArea.append(el("p", data.scripts.length || data.catalog.length ? "No scripts match this view. Try All, clear the search, or select All statuses." : "Your script list is empty. Click Import, select a Tampermonkey JSON backup, TornPDA JSON export or extracted .user.js files, review the preview, then click Import these entries. ScriptLink cannot automatically read another script manager's inventory."));
        for (const r of rows) {
            const card = el("article", undefined, "sl-card");
            const head = el("div", undefined, "sl-row"), title = el("strong", r.name);
            head.append(title, el("span", r.category, "sl-chip"));
            if (r.faction?.supported) head.append(el("span", "Faction supported", "sl-chip sl-supported"));
            if (r.sourceUrl) head.append(link(r.sourceUrl, "🔗", "Source page for " + r.name));
            if (r.downloadUrl) head.append(link(r.downloadUrl, "Install", "Open installer for " + r.name));
            card.append(head, el("p", `${r.mine ? "In your list" : "Catalog only"} · Compatibility: ${r.compatibility} · Reference version: ${r.version || "unknown"}`, "sl-muted"));
            if (r.tags) card.append(el("p", "Tags: " + r.tags));
            if (r.notes) card.append(el("p", r.notes));
            if (r.faction?.version) card.append(el("p", "Faction reference version: " + r.faction.version + (r.faction.reviewedAt ? " · Reviewed " + r.faction.reviewedAt : ""), "sl-muted"));
            if (!r.sourceUrl && !r.downloadUrl) card.append(el("p", "Source link missing or blocked by sanitization. Edit to add a public source.", "sl-warning"));
            const controls = el("div", undefined, "sl-row");
            if (r.mine) {
                const status = data.states.find(s => s.id === r.id)?.status || "Unknown";
                controls.append(field("This device (manual)", select(Core.statuses, status, value => change(() => {
                    data.states = data.states.filter(s => s.id !== r.id); data.states.push({id: r.id, status: value, version: "", checkedAt: new Date().toISOString()});
                }))), button("Edit", () => showEditor(r)), button("Remove from list", async () => {
                    if (!confirm("Remove " + r.name + " from your shared list? This does not uninstall it. Its device status entries will also be removed.")) return;
                    await change(() => {data.scripts = data.scripts.filter(s => s.id !== r.id); data.states = data.states.filter(s => s.id !== r.id);});
                }));
                for (const d of data.devices.filter(d => d.id !== data.deviceId)) {const state = d.states.find(s => s.id === r.id); if (state) card.append(el("p", `${d.label}: ${state.status}${state.version ? " v" + state.version : ""}${state.checkedAt ? " · " + new Date(state.checkedAt).toLocaleDateString() : ""}`, "sl-muted"));}
            } else controls.append(button("Add to my list", () => addMany([r])));
            card.append(controls); listArea.append(card);
        }
        setBusy();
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
    function renderConflicts() {
        const box = el("section", undefined, "sl-conflicts"); box.append(el("h3", "Choose which version to keep"));
        data.conflicts.forEach((conflict, index) => {
            const item = el("div", undefined, "sl-card");
            item.append(el("strong", conflict.kind === "device" ? "Device status conflict" : (conflict.local?.name || conflict.remote?.name || "Removed script")));
            for (const side of ["local", "remote"]) {
                const value = conflict[side];
                item.append(el("pre", side + ": " + (value ? JSON.stringify(value, null, 2) : "Removed")), button("Keep " + side, () => change(() => {
                    const current = data.conflicts[index]; if (!current || current.id !== conflict.id || current.kind !== conflict.kind) throw new Error("Conflict list changed; review again.");
                    const key = conflict.kind === "device" ? "states" : "scripts";
                    data[key] = data[key].filter(r => r.id !== conflict.id);
                    if (value) data[key].push(conflict.kind === "device" ? Core.deviceStates([value])[0] : Core.record(value));
                    data.conflicts.splice(index, 1);
                })));
            }
            box.append(item);
        }); listArea.append(box);
    }
    function showEditor(raw = null) {
        const old = panel.querySelector(".sl-editor"); if (old) old.remove();
        editOriginal = raw ? Core.record(raw) : null;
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
                if (editOriginal && !Core.equal(current, editOriginal)) throw new Error("This script changed in another tab. Reopen Edit to avoid overwriting it.");
                if (!raw && data.scripts.some(s => Core.identityEqual(s, r))) throw new Error("This script is already in your list.");
                data.scripts = data.scripts.filter(s => s.id !== r.id); data.scripts.push(r);
                if (raw && installedVersion.value.trim()) {const prior = data.states.find(s => s.id === r.id); data.states = data.states.filter(s => s.id !== r.id); data.states.push({id: r.id, status: prior?.status || "Unknown", version: Core.scrub(installedVersion.value, 40), checkedAt: new Date().toISOString()});}
            }); box.remove(); notify("Saved. Public URLs have tracking/query parameters removed; possible credentials are redacted.");
        }), button("Cancel", () => box.remove()));
        form.addEventListener("submit", event => event.preventDefault()); box.append(form); revealSection(box); controls.name.focus();
    }
    function revealSection(box) {
        showSettings = false; settingsArea.hidden = true;
        listArea.before(box);
        const heading = box.querySelector("h3");
        if (heading) {heading.tabIndex = -1; heading.focus();}
        if (typeof box.scrollIntoView === "function") box.scrollIntoView({block: "start"});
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
                        const source = Core.meta(item.source) ? item.source : new TextDecoder("utf-8", {fatal: true}).decode(Uint8Array.from(atob(item.source), character => character.charCodeAt(0)));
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
        const box = el("section", undefined, "sl-import-preview sl-card");
        const overwrite = el("input"); overwrite.type = "checkbox";
        box.append(el("h3", "Review sanitized import"), el("p", `${pendingImport.length} Torn scripts found; ${skipped} unrecognized or non-Torn entries skipped. ${issues.length} files could not be imported. Source code, API keys and manager settings are excluded.`));
        if (issues.length) {const list = el("ul"); issues.forEach(issue => list.append(el("li", issue))); box.append(list);}
        if (pendingImport.length) {
            const preview = el("textarea"); preview.readOnly = true; preview.setAttribute("aria-label", "Sanitized import preview"); preview.value = JSON.stringify(Core.manifest(pendingImport, [config.credential]), null, 2); preview.style.height = "180px";
            box.append(field("Replace metadata for matching entries (default keeps existing entries)", overwrite), preview, button("Import these entries", async () => {
                await addMany(pendingImport, overwrite.checked);
                pendingImport = []; box.remove();
                view = "My scripts"; search = ""; packageFilter = ""; statusFilter = "All statuses";
                searchInput.value = ""; statusSelect.value = statusFilter; renderList();
            }));
        } else box.append(el("p", "Nothing to import. Choose a Tampermonkey JSON backup, TornPDA script export, ScriptLink manifest, or userscripts with an explicit torn.com match. You can also use Add script."));
        box.append(button("Cancel", () => {pendingImport = []; box.remove();}));
        revealSection(box);
        notify(pendingImport.length ? "Review the import preview below, then click Import these entries to save your list." : (issues[0] || "No Torn scripts found. See the import preview for guidance."), !pendingImport.length);
        MyDebug.log({event: "Import preview ready", accepted: pendingImport.length, skipped, failedFiles: issues.length});
    }
    function exportList(rows, label) {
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
            button("Copy JSON", async () => {text.select(); if (typeof GM_setClipboard === "function") await Promise.resolve(GM_setClipboard(payload, "text")); else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(payload); else if (!document.execCommand("copy")) throw new Error("Select the JSON and copy it manually."); notify("Sanitized manifest copied.");}),
            button("Close preview", () => {URL.revokeObjectURL(url); box.remove();}));
        const old = panel.querySelector(".sl-export"); if (old) {const a = old.querySelector("a"); if (a) URL.revokeObjectURL(a.href); old.remove();}
        revealSection(box);
    }
    function renderSettings() {
        if (settingsArea.childElementCount) return;
        settingsArea.append(el("h3", "Sheets connection"), el("p", "One private workbook, one credential per device. Use the same member ID for your phone and PC. No Torn API key is needed."));
        const url = textInput(config.endpoint, "https://script.google.com/macros/s/.../exec"), token = textInput("", "Paste your device credential; leave blank to keep it"); token.type = "password"; token.autocomplete = "off";
        const auto = el("input"); auto.type = "checkbox"; auto.checked = config.auto;
        settingsArea.append(field("Apps Script deployment URL", url), field("Device credential", token), field("Sync after edits and when returning to Torn", auto),
            button("Save connection and sync", async () => {
                const newEndpoint = endpoint(url.value), credential = wdField(token).value.trim() || config.credential;
                if(newEndpoint!==config.endpoint&&!wdField(token).value.trim())throw Error('Reenter the device credential for the new destination.');
                if (!/^slk_[a-f0-9]{64}$/.test(credential)) throw new Error("Paste the credential issued by the workbook owner. This is not a Torn API key.");
                const next = {endpoint:newEndpoint,credential,auto:auto.checked};
                if(await localAdapter.set(CONFIG_KEY,privateStore?next:{...next,credential:""})===false)throw Error('Storage denied');
                config=next;wdField(token).value='';wd?.refresh();await sync();
            }), button("Disconnect", async () => {clearTimeout(syncTimer); config = {...config, credential: ""}; wdField(token).value = ""; await localAdapter.set(CONFIG_KEY, config); notify("Credential removed from this device. Your cached list remains available.");}),
            button("Start separate profile", async () => {
                if (!confirm("Have you exported any unsynced changes? This clears this device's local list and connection. It does not delete anything from Sheets.")) return;
                clearTimeout(syncTimer); await lockLocal(async () => {data = blank(); await persist();}); config = {endpoint: "", credential: "", auto: true}; await localAdapter.set(CONFIG_KEY, config); url.value = ""; wdField(token).value = ""; renderList(); notify("Local profile cleared. You can connect another profile or import a backup.");
            }));
        settingsArea.append(el("p", privateStore ? "Device credentials are stored in private manager storage, excluded from every ScriptLink export." : "This environment has no recognized private storage. The credential stays in memory and must be re-entered after a reload. Lists can still be cached.", "sl-muted"));
        settingsArea.append(el("p", "Imported broad-match scripts without an explicit torn.com target are skipped. You may add them manually after confirming they are for Torn. A source link or an imported manifest is not a security review."));
        const debug = el("div", undefined, "sl-row");
        debug.append(button("🪲", () => MyDebug.toggleView(), "Open debugger"));
        const copy = el("button", "📋 Copy Logs to Clipboard"); copy.type = "button"; copy.addEventListener("click", function () { void MyDebug.copy(this); }); debug.append(copy);
        settingsArea.append(el("h3", "Diagnostics & support"), debug);
        const slot = el("div"); slot.id = "torn-scriptlink-support-slot"; settingsArea.append(slot);
        wdProtect(token,'ScriptLink device credential');
        settingsArea.append(Object.assign(el('a','Google terms'),{href:'https://policies.google.com/terms',target:'_blank',rel:'noopener noreferrer'}));
        wdLocal(slot);debug.dataset.wdDiagnostics='';
    }
    function mount() {
        if (!document.body) return;
        if (root) {if (!root.isConnected) document.body.append(root); return;}
        root = el("div"); root.id = "torn-scriptlink";
        const style = el("style"); style.textContent = `
        #torn-scriptlink{font:14px/1.45 system-ui,sans-serif;color:#eef4fa;position:relative;z-index:2147483000}
        #torn-scriptlink *{box-sizing:border-box}#torn-scriptlink [hidden]{display:none!important}
        #torn-scriptlink button,#torn-scriptlink input,#torn-scriptlink select,#torn-scriptlink textarea{font:inherit;color:#edf5ff;background:#172a3a;border:1px solid #496178;border-radius:7px;padding:9px;min-height:40px}
        #torn-scriptlink button{cursor:pointer}#torn-scriptlink button:disabled{opacity:.55;cursor:wait}#torn-scriptlink button:hover{border-color:#75d8ca}
        #torn-scriptlink :focus-visible{outline:2px solid #8fe9dc;outline-offset:2px}#torn-scriptlink a{color:#8ce8db;text-decoration:underline;padding:7px;display:inline-block}
        #torn-scriptlink .sl-launch{position:fixed;right:12px;bottom:90px;background:#15584f;box-shadow:0 5px 20px #0006}
        #torn-scriptlink .sl-panel{position:fixed;inset:4vh max(12px,calc((100vw - 1040px)/2));background:#0d1b27;border:1px solid #446176;border-radius:14px;box-shadow:0 15px 80px #000b;display:flex;flex-direction:column;padding:16px;gap:12px;max-height:92vh;overflow:hidden}
        #torn-scriptlink .sl-head{display:flex;align-items:center;gap:10px}#torn-scriptlink .sl-head strong{font-size:20px;flex:1}#torn-scriptlink .sl-scroll{overflow:auto;min-height:0;padding:2px 5px 12px}
        #torn-scriptlink .sl-nav,#torn-scriptlink .sl-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#torn-scriptlink .sl-nav{max-height:136px;overflow:auto}
        #torn-scriptlink .sl-active{background:#246558;border-color:#9ce9d8}#torn-scriptlink .sl-toolbar{display:flex;gap:8px;flex-wrap:wrap}#torn-scriptlink .sl-toolbar input{flex:1;min-width:150px}
        #torn-scriptlink .sl-card{border:1px solid #324c63;background:#122534;border-radius:10px;padding:14px;margin:12px 0}#torn-scriptlink p{margin:8px 0}#torn-scriptlink h3{font-size:16px;margin:12px 0 8px}
        #torn-scriptlink .sl-chip{font-size:12px;background:#284152;border-radius:99px;padding:4px 9px}#torn-scriptlink .sl-supported{background:#1f5946}#torn-scriptlink .sl-muted{color:#b3c5d5;font-size:12px}
        #torn-scriptlink .sl-field{display:flex;flex-direction:column;gap:5px;margin:8px 0}#torn-scriptlink .sl-field span{font-size:12px;color:#bed1df}#torn-scriptlink .sl-field input[type=checkbox]{align-self:start;width:22px;min-height:22px}
        #torn-scriptlink textarea{width:100%;min-height:90px}#torn-scriptlink pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;font-size:12px}
        #torn-scriptlink .sl-error,#torn-scriptlink .sl-warning{color:#ffc6a1}#torn-scriptlink .sl-message{font-size:13px;margin:0}#torn-scriptlink .sl-conflicts{border:2px solid #f4b777;padding:10px}
        @media(max-width:600px){#torn-scriptlink .sl-panel{inset:8px 6px;max-height:calc(100dvh - 16px);padding:10px}#torn-scriptlink .sl-head strong{font-size:17px}#torn-scriptlink .sl-nav{max-height:120px}#torn-scriptlink .sl-nav button{font-size:12px;padding:7px}#torn-scriptlink .sl-card{padding:11px}}
        `; root.append(style);
        const launch = button("🔗 ScriptLink", async () => {await reload(); panel.hidden = !panel.hidden; if (!panel.hidden) {renderList(); panel.querySelector(".sl-close").focus(); if (Date.now() - Date.parse(data.lastSync || 0) > 300000 || !data.lastSync) scheduleSync();}}); launch.className = "sl-launch";
        panel = el("section", undefined, "sl-panel"); panel.hidden = true; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Torn ScriptLink");
        const head = el("div", undefined, "sl-head"), close = el("button", "Close", "sl-close"); close.type = "button"; close.onclick = () => {panel.hidden = true; launch.focus();};
        head.append(el("strong", "Torn ScriptLink"), el("span", "v" + APP_VERSION, "sl-muted"), button("Settings", () => {if(wd?.select())return;showSettings = !showSettings; settingsArea.hidden = !showSettings;}), close);
        messageArea = el("p", "Sheets sync for your script lists. Installations remain under your control.", "sl-message"); messageArea.setAttribute("role", "status");
        stats = el("p", "", "sl-muted");
        const toolbar = el("div", undefined, "sl-toolbar"), find = textInput("", "Search names, tags and notes"); find.setAttribute("aria-label", "Search scripts"); find.oninput = () => {search = find.value.toLowerCase(); renderList();};
        searchInput = find;
        const file = el("input"); file.type = "file"; file.multiple = true; file.accept = ".json,.js,.txt,.zip"; file.hidden = true;
        file.onchange = () => {const files = Array.from(file.files || []); file.value = ""; if (files.length) void importSelectedFiles(files);};
        const importButton = el("button", "Import"); importButton.type = "button";
        // Open directly in the user's click handler. action() disables inputs,
        // which would disable this file input before its native picker opens.
        importButton.addEventListener("click", () => {if (!busy) file.click();});
        toolbar.append(find, button("Sync now", sync), button("Add script", () => showEditor()), importButton, button("Backup my list", () => exportList(data.scripts, "My Torn scripts")), button("Export this view", () => exportList(filtered(), view === "Packages" ? packageFilter : view)), file);
        nav = el("nav", undefined, "sl-nav"); nav.setAttribute("aria-label", "Script views");
        for (const label of ["All", "My scripts", "Faction supported", "Packages", ...Core.categories]) nav.append(button(label, () => {view = label; renderList();}));
        const filter = select(["All statuses", ...Core.statuses], statusFilter, value => {statusFilter = value; renderList();}); filter.setAttribute("aria-label", "Filter this device's status");
        statusSelect = filter;
        const scroller = el("div", undefined, "sl-scroll"); settingsArea = el("section"); settingsArea.hidden = true; listArea = el("section");
        scroller.append(settingsArea, listArea); panel.append(head, messageArea, stats, toolbar, nav, filter, scroller); root.append(launch, panel); document.body.append(root);
        renderSettings(); renderList();
        wdJoin(()=>deckPanel(settingsArea),()=>config.credential?(privateStore?'configured':'session'):'missing');
        const observer = new MutationObserver(() => {if (document.body && !root.isConnected) document.body.append(root); if (observedBody !== document.body) observe();});
        let observedBody;
        function observe() {observer.disconnect(); observedBody = document.body; observer.observe(document.documentElement, {childList: true}); if (observedBody) observer.observe(observedBody, {childList: true});}
        observe();
        panel.addEventListener("keydown", e => {if (e.key === "Escape") {panel.hidden = true; launch.focus();}});
        MyDebug.log({event: "Mounted", version: APP_VERSION, nativePDAStorage: !!nativeStorage, privateCredentialStore: privateStore});
    }
    async function start() {
        try {
            const saved = await localAdapter.get(CONFIG_KEY, {});
            config = {endpoint: typeof saved.endpoint === "string" ? saved.endpoint : "", credential: privateStore && typeof saved.credential === "string" ? saved.credential : "", auto: saved.auto !== false};
            await reload();
            if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, {once: true}); else mount();
            document.addEventListener("visibilitychange", () => {if (!document.hidden && (dirty() || !data.lastSync || Date.now() - Date.parse(data.lastSync) > 300000)) scheduleSync();});
            window.addEventListener("online", scheduleSync);
            if (typeof GM_addValueChangeListener === "function") GM_addValueChangeListener(CACHE_KEY, () => {if (!busy) void reload().then(renderList).catch(() => notify("Could not reload the saved list.", true));});
            window.addEventListener("storage", e => {if (e.key === CACHE_KEY && !busy) void reload().then(renderList).catch(() => {});});
            scheduleSync();
        } catch (e) {MyDebug.log({event: "Initialization failed", message: Core.scrub(e.message, 200)}, "ERROR"); mount(); notify("Saved data could not be loaded. Do not reset until you have checked your backup. " + Core.scrub(e.message, 160), true);}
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


})(typeof GM_info !== "undefined" && GM_info && GM_info.script ? GM_info : {script: {name: "Torn ScriptLink"}, scriptHandler: "Unknown"});

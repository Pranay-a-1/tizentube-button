// TizenTube Button: Samsung hard-codes the remote's YouTube button to its own app, so this
// background service watches for that app starting and reacts:
//   TizenTube installed and ready      -> close Samsung's YouTube, then open TizenTube
//   TizenTube was here, now removed    -> close Samsung's YouTube (the button does "nothing")
//   TizenTube never seen on this TV    -> leave YouTube alone
//   TizenTube still starting after boot-> close Samsung's YouTube, press again later
//   anything unclear, or switched off  -> leave YouTube alone
// It also opens the Overlay Clock app after power-on, because native apps can't start themselves.
// Read-only log: http://<TV IP>:8199/status
(function () {
    'use strict';
    var http = require('http');
    var net = require('net');
    var os = require('os');
    var fs = require('fs');

    var CFG = { rest: 8001, dial: 8080, proxy: 8101, status: 8199, poll: 500, settle: 700, quick: 200, reask: 1500, giveUp: 6000, guard: 5000, launch: 20000, reclose: 3000, list: 12000, warmup: 15000, clockDelay: 5000, clockRetry: 15000,
        appear: 10000, bootTime: 300, file: '/home/owner/share/tizentube-button.json' };
    var VERSION = '1.4.1';
    var YOUTUBE = '111299001912';
    var CLOCK_ID = 'M7ClockOv1.clock', CLOCK_NAME = 'Overlay Clock';
    var clockId = CLOCK_ID;
    var clockState = 'not checked yet';
    // TizenTube's own id. Installers may change it; other ids are found by name.
    var TT_IDS = ['xvvl3S1TT1.TizenTubeStandalone'];
    var YT_PATH = '/api/v2/applications/' + YOUTUBE;

    var startedAt = Date.now();
    var events = [];
    var host = null;      // address the TV's own API answers on
    var lastError = '';
    // Kept on the TV. tizenTube: its id, remembered because listing all apps takes seconds, and
    // because "was here once" decides what the button does when it's gone.
    var saved = { enabled: true, tizenTube: null };
    var knownId = null;
    var lastFound = 'not checked yet';
    var waiting = null;   // callbacks sharing one running app list request
    // 'new' = first check, 'idle' = YouTube not running, 'pending' = started, not on screen yet,
    // 'handling' = reacting to it, 'closed' = asked it to close, 'left' = YouTube deliberately left open
    var mode = 'new';
    var closedAt = 0, closeTries = 0, startedRunning = 0;
    var wasVisible = false;

    function log(msg) {
        events.push(new Date().toISOString() + ' ' + msg);
        if (events.length > 50) events.shift();
    }

    function load() {
        try {
            var j = JSON.parse(fs.readFileSync(CFG.file, 'utf8'));
            if (typeof j.enabled === 'boolean') saved.enabled = j.enabled;
            if (typeof j.tizenTube === 'string' && /^[\w.-]{1,120}$/.test(j.tizenTube)) saved.tizenTube = j.tizenTube;
        } catch (e) { if (e.code !== 'ENOENT') log('settings not readable, using defaults: ' + e.message); }
        knownId = saved.tizenTube;
    }

    // Written next to the old file and renamed, so a power cut can't leave half a file.
    function save() {
        try {
            fs.writeFileSync(CFG.file + '.tmp', JSON.stringify(saved));
            fs.renameSync(CFG.file + '.tmp', CFG.file);
            return true;
        } catch (e) { log('settings not saved: ' + e.message); return false; }
    }

    function remember(id) {
        knownId = id;
        if (saved.tizenTube !== id) { saved.tizenTube = id; save(); }
    }

    // IP literals only: name lookups can hang in Tizen services.
    function lanIp() {
        var all = os.networkInterfaces();
        for (var name in all) {
            for (var i = 0; i < all[name].length; i++) {
                var a = all[name][i];
                if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address;
            }
        }
        return null;
    }

    function request(method, ip, port, path, cb) {
        var done = false;
        function finish(err, status, body) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            cb(err, status, body);
        }
        var req = http.request({ host: ip, port: port, path: path, method: method, agent: false,
            headers: method === 'POST' ? { 'Content-Length': 0 } : {} }, function (res) {
            var body = '';
            res.setEncoding('utf8');
            res.on('data', function (d) { body += d; });
            res.on('end', function () { finish(null, res.statusCode, body); });
            res.on('error', finish);
        });
        var timer = setTimeout(function () { finish(new Error('timeout')); req.destroy(); }, 4000);
        req.on('error', finish);
        req.end();
    }

    // cb(err) | cb(null, running, visible), on the address that worked last, else on each candidate.
    function youtubeState(cb) {
        var lan = lanIp();
        var candidates = host ? [host] : ['127.0.0.1'].concat(lan ? [lan] : []);
        (function next(i, err) {
            if (i >= candidates.length) { host = null; return cb(err); }
            request('GET', candidates[i], CFG.rest, YT_PATH, function (e, status, body) {
                if (e) return next(i + 1, e);
                if (host !== candidates[i]) { host = candidates[i]; log('TV API answers on ' + host); }
                if (status === 404) return cb(null, false, false);
                var app = null;
                try { app = JSON.parse(body); } catch (x) { /* not JSON */ }
                // An odd answer must not look like YouTube closing and starting again.
                if (status !== 200 || !app || typeof app.running !== 'boolean') return cb(new Error('odd answer, HTTP ' + status));
                cb(null, app.running, app.visible === true);
            });
        })(0, null);
    }

    // Quick check of one id: 'yes' | 'no' | 'unknown'
    function checkId(id) {
        try {
            return tizen.application.getAppInfo(id) ? 'yes' : 'unknown';
        } catch (e) {
            return e && e.name === 'NotFoundError' ? 'no' : 'unknown';
        }
    }

    // cb('yes', id) | cb('no') | cb('unknown')
    function findTizenTube(cb) {
        if (knownId && checkId(knownId) !== 'no') return cb('yes', knownId);
        knownId = null;
        for (var i = 0; i < TT_IDS.length; i++) {
            if (checkId(TT_IDS[i]) === 'yes') { remember(TT_IDS[i]); lastFound = 'yes'; return cb('yes', knownId); }
        }
        searchApps(cb);
    }

    // Slow search through all apps by name, since the installer may have given TizenTube another id.
    // 'no' only when every sign agrees that it's gone.
    function searchApps(cb) {
        if (waiting) { waiting.push(cb); return; }
        waiting = [cb];
        var began = Date.now();
        var done = false;
        function finish(state, id) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (id) remember(id); else knownId = null;
            lastFound = state;
            log('searched apps in ' + (Date.now() - began) + ' ms: ' + (id || state));
            var list = waiting;
            waiting = null;
            for (var i = 0; i < list.length; i++) list[i](state, id);
        }
        var timer = setTimeout(function () { log('app list: no answer'); finish('unknown'); }, CFG.list);
        function failed(e) { log('app list: ' + (e && (e.name + ' ' + e.message))); finish('unknown'); }
        try {
            tizen.application.getAppsInfo(function (apps) {
                var byId = null, byName = null;
                for (var i = 0; i < apps.length; i++) {
                    var id = String(apps[i].id);
                    if (/\.TizenTubeStandalone$/.test(id)) byId = byId || id;
                    else if (apps[i].name === 'TizenTube') byName = byName || id;
                }
                if (byId || byName) return finish('yes', byId || byName);
                request('GET', host || '127.0.0.1', CFG.dial, '/ws/app/TizenTube', function (e, status) {
                    if (e || status !== 404) return finish('unknown');
                    proxyReady(function (up) { finish(up ? 'unknown' : 'no'); });
                });
            }, failed);
        } catch (e) { failed(e); }
    }

    // Opens the clock unless it's already running. Keeps trying for a few minutes: the TV
    // may refuse while it is still starting up.
    function startClock(triesLeft) {
        function again(why) {
            if (why !== clockState) log('clock: ' + why);
            clockState = why;
            if (triesLeft > 1) setTimeout(function () { startClock(triesLeft - 1); }, CFG.clockRetry);
        }
        if (!host) return again('waiting for the TV');
        if (mode === 'pending' || mode === 'handling') return again('waiting for YouTube');
        clockRunning(function (e, status, running) {
            if (e) return again('check failed: ' + e.message);
            if (status === 404) return findClock(function (id) {
                if (id) { clockId = id; return again('found as ' + id); }
                clockState = 'not installed';
                log('clock: not installed');
            });
            // With the clock showing, the TV reports every app as not visible. A YouTube waiting in
            // the background has to go first, or the next press couldn't be told apart from it.
            youtubeState(function (err, ytRunning, visible) {
                if (!err && ytRunning && !visible && mode === 'left' && saved.enabled && knownId) {
                    log('YouTube was open in the background');
                    return closeYouTube(launch);
                }
                launch();
            });
            function launch() { if (running) { clockState = 'running'; log('clock: running'); } else open(); }
        });
        function open() {
            try {
                tizen.application.launch(clockId, function () { again('opened, checking'); },
                    function (err) { again('could not open: ' + (err && (err.name + ' ' + err.message))); });
            } catch (err) { again('could not open: ' + (err && (err.name + ' ' + err.message))); }
        }
    }

    // cb(err) | cb(null, status, running)
    function clockRunning(cb) {
        request('GET', host, CFG.rest, '/api/v2/applications/' + clockId, function (e, status, body) {
            var running = false;
            try { running = JSON.parse(body).running === true; } catch (x) { /* not JSON */ }
            cb(e, status, running);
        });
    }

    // Only needed when the installer gave the clock another id.
    function findClock(cb) {
        try {
            tizen.application.getAppsInfo(function (apps) {
                for (var i = 0; i < apps.length; i++) if (apps[i].name === CLOCK_NAME) return cb(String(apps[i].id));
                cb(null);
            }, function () { cb(null); });
        } catch (e) { cb(null); }
    }

    // Learn the id before the first press; the app list can be slow just after start-up.
    function warmUp() {
        findTizenTube(function (state) { if (state === 'unknown') setTimeout(warmUp, CFG.warmup); });
    }

    // On the LAN address, because that is the one TizenTube's player uses.
    function proxyReady(cb) {
        var done = false;
        var s = net.connect(CFG.proxy, lanIp() || host);
        function finish(ok) { if (done) return; done = true; s.destroy(); cb(ok); }
        s.setTimeout(2000, function () { finish(false); });
        s.on('connect', function () { finish(true); });
        s.on('error', function () { finish(false); });
    }

    function openTizenTube(id, cb) {
        var done = false;
        var began = Date.now();
        function finish(ok, msg) { if (done) return; done = true; clearTimeout(timer); log(msg); cb(ok); }
        function failed(e) { finish(false, 'could not open ' + id + ': ' + (e && (e.name + ' ' + e.message))); }
        var timer = setTimeout(function () { finish(false, 'could not open ' + id + ': no answer'); }, CFG.launch);
        try {
            tizen.application.launch(id, function () { finish(true, 'TV accepted opening TizenTube (' + id + ') in ' + (Date.now() - began) + ' ms'); }, failed);
        } catch (e) { failed(e); }
    }

    function askClose(cb) {
        request('DELETE', host, CFG.rest, YT_PATH, function (e, status) {
            log('close YouTube: ' + (e ? e.message : 'HTTP ' + status));
            cb();
        });
    }

    function closeYouTube(cb) {
        askClose(function () {
            mode = 'closed';
            closedAt = Date.now();
            cb();
        });
    }

    // cb(true) once YouTube has stayed closed for a moment, cb(false) if the TV won't close it.
    // It can need several requests while YouTube is still loading.
    function closeUntilGone(cb) {
        var began = Date.now(), askedAt = 0, goneAt = 0;
        (function check() {
            youtubeState(function (err, running) {
                var now = Date.now();
                if (!err && !running) {
                    if (!goneAt) goneAt = now;
                    if (now - goneAt >= CFG.settle) return cb(true);
                } else {
                    goneAt = 0;
                    if (now - began > CFG.giveUp) return cb(false);
                    if (!err && now - askedAt >= CFG.reask) {
                        askedAt = now;
                        return askClose(function () { setTimeout(check, CFG.quick); });
                    }
                }
                setTimeout(check, CFG.quick);
            });
        })();
    }

    // For a few seconds after TizenTube opened: did YouTube come back on top of it?
    function youtubeReturns(cb) {
        var until = Date.now() + CFG.guard;
        (function check() {
            youtubeState(function (err, running) {
                if (!err && running) return cb(true);
                if (Date.now() > until) return cb(false);
                setTimeout(check, CFG.quick);
            });
        })();
    }

    // YouTube has to be gone before TizenTube opens. Otherwise it can finish loading on top of
    // TizenTube, and closing it then leaves the home screen showing.
    function switchTo(id, triesLeft, cb) {
        closeUntilGone(function (gone) {
            // Better on top of YouTube than not at all, on a TV that won't close it.
            if (!gone) log('YouTube does not close: opening TizenTube over it');
            openTizenTube(id, function (ok) {
                if (!ok) {
                    knownId = null;
                    if (triesLeft <= 1) { log('press again to retry'); return cb(gone); }
                    return searchApps(function (state, newId) {   // the remembered id may be out of date
                        if (state === 'yes' && newId !== id) return switchTo(newId, 1, cb);
                        log('press again to retry');
                        cb(gone);
                    });
                }
                if (!gone) return cb(false);
                youtubeReturns(function (back) {
                    if (!back) return cb(true);
                    // Left running, it could hide the next press.
                    if (triesLeft <= 1) { log('YouTube keeps coming back: press again to retry'); return closeUntilGone(cb); }
                    log('YouTube came back: switching again');
                    switchTo(id, triesLeft - 1, cb);
                });
            });
        });
    }

    function handle(done) {
        log('YouTube started');
        mode = 'handling';
        closeTries = 0;
        function cb() { if (mode === 'handling') mode = 'left'; done(); }
        findTizenTube(function (installed, id) {
            if (installed === 'unknown') { log('TizenTube seems installed but was not found: leaving YouTube alone'); return cb(); }
            if (installed === 'no') {
                if (!saved.tizenTube) { log('TizenTube is not installed: leaving YouTube alone'); return cb(); }
                log('TizenTube was removed: button does nothing');
                return closeYouTube(cb);
            }
            proxyReady(function (ready) {
                // The older TizenTube build has no proxy, so this only counts shortly after power-on.
                if (!ready && os.uptime() < CFG.bootTime) { log('TizenTube is not ready: press again in a minute'); return closeYouTube(cb); }
                switchTo(id, 3, function (gone) {
                    if (gone) mode = 'idle';   // YouTube running from here on is a new press
                    cb();
                });
            });
        });
    }

    function poll() {
        function again() { setTimeout(poll, CFG.poll); }
        youtubeState(function (err, running, visible) {
            var msg = err ? 'TV API: ' + err.message : '';
            if (msg && msg !== lastError) log(msg);
            lastError = msg;
            if (err) return again();
            var appeared = visible && !wasVisible;
            wasVisible = visible;
            if (!running) { mode = 'idle'; return again(); }
            if (!saved.enabled) { mode = 'left'; return again(); }
            if (mode === 'new') mode = 'left', appeared = visible;
            if (mode === 'left') return appeared ? handle(again) : again();
            if (mode === 'idle') {
                if (visible) return handle(again);
                // Some TVs start YouTube in the background by themselves, so wait until it's on
                // screen. That can't be seen while the clock is showing: then starting has to do.
                mode = 'pending';
                startedRunning = Date.now();
                return clockRunning(function (e, status, clockOn) { return clockOn ? handle(again) : again(); });
            }
            if (mode === 'pending') {
                if (visible) return handle(again);
                if (Date.now() - startedRunning > CFG.appear) { log('YouTube started in the background: ignored'); mode = 'left'; }
                return again();
            }
            if (mode === 'closed' && Date.now() - closedAt > CFG.reclose) {
                if (++closeTries > 3) { log('YouTube does not close: leaving it alone'); mode = 'left'; return again(); }
                return closeYouTube(again);
            }
            again();
        });
    }

    function fromThisTv(req) {
        var from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
        if (from === '::1' || /^127\./.test(from)) return true;
        var all = os.networkInterfaces();
        for (var name in all) for (var i = 0; i < all[name].length; i++) if (all[name][i].address === from) return true;
        return false;
    }

    function answer(res, status, type, body) {
        res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(body);
    }

    // The switch can only be changed from the TV itself, with the app's own page.
    function changeSettings(req, res) {
        if (!fromThisTv(req)) { res.writeHead(403); return res.end(); }
        if (req.method === 'OPTIONS') {
            res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'X-TizenTube-Button' });
            return res.end();
        }
        if (req.method !== 'POST' || !req.headers['x-tizentube-button']) { res.writeHead(400); return res.end(); }
        var body = '';
        req.on('data', function (d) { body += d; if (body.length > 1000) req.destroy(); });
        req.on('end', function () {
            var wanted = null;
            try { wanted = JSON.parse(body).enabled; } catch (e) { /* not JSON */ }
            if (typeof wanted !== 'boolean') return answer(res, 400, 'text/plain', 'enabled must be true or false');
            saved.enabled = wanted;
            log('switched ' + (wanted ? 'on' : 'off'));
            answer(res, 200, 'application/json', JSON.stringify({ enabled: wanted, stored: save() }));
        });
    }

    function statusText() {
        return 'TizenTube Button ' + VERSION + ' running for ' + Math.round((Date.now() - startedAt) / 1000) + ' s, node ' + process.version +
            '\nswitch: ' + (saved.enabled ? 'on' : 'off') + '\nTV API: ' + (host || 'not reached yet') +
            '\nTizenTube installed: ' + (knownId ? 'yes (' + knownId + ')' : lastFound) + '\nclock: ' + clockState +
            '\n\n' + events.join('\n') + '\n';
    }

    var server = http.createServer(function (req, res) {
        if (req.url === '/settings') return changeSettings(req, res);
        if (req.method === 'GET' && req.url === '/status') return answer(res, 200, 'text/plain', statusText());
        if (req.method === 'GET' && req.url === '/state') return answer(res, 200, 'application/json', JSON.stringify({ enabled: saved.enabled, text: statusText() }));
        res.writeHead(404);
        res.end();
    });
    // The port doubles as a lock: a second copy of the service must not react to the same press.
    server.on('error', function (e) { log('status port: ' + e.message); if (e.code !== 'EADDRINUSE') poll(); });
    server.listen(CFG.status, '0.0.0.0', function () { log('service started ' + Math.round(os.uptime()) + ' s after power-on');
        load();
        poll();
        warmUp();
        setTimeout(function () { startClock(20); }, CFG.clockDelay);
    });
})();

if (typeof module !== 'undefined') {
    module.exports = { onStart: function () {}, onRequest: function () {}, onStop: function () {} };
}

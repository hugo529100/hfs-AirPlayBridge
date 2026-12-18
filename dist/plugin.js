// AirPlay → DLNA bridge for HFS MusicBroadcast
// Bundles AirConnect (MIT, https://github.com/philippe44/AirConnect)
exports.repo = 'hugo529100/hfs-AirPlayBridge'
exports.version = 2.1
exports.description = 'AirPlay to DLNA bridge for HFS MusicBroadcast (Windows/Linux/Android); optional ICY song metadata'
exports.apiRequired = 8.87

exports.config = {
    nameFormat: {
        type: 'string',
        defaultValue: '%s',
        label: 'AirPlay device name',
        helperText: 'C format string; %s is the UPnP renderer name. Default "%s" adds no prefix or suffix, so the AirPlay name matches the MusicBroadcast DLNA name.'
    },
    codec: {
        type: 'select',
        defaultValue: 'wav',
        label: 'Audio codec',
        options: {
            'WAV (uncompressed, HiFi)': 'wav',
            'FLAC (lossless, smaller)': 'flac',
            'MP3 320 kbps': 'mp3:320',
            'MP3 192 kbps': 'mp3:192'
        },
        helperText: 'Default is WAV, the highest-quality (uncompressed PCM) option. Song metadata requires MP3/AAC; enabling metadata forces mp3:320.'
    },
    metadata: {
        type: 'boolean',
        defaultValue: false,
        label: 'Send ICY song metadata to HFS',
        helperText: 'Off by default so the codec stays WAV/FLAC. AirConnect only sends StreamTitle for MP3/AAC; enabling this forces mp3:320 (lossy).'
    },
    onlyModels: {
        type: 'string',
        defaultValue: '2.4',
        label: 'Only bridge these UPnP model numbers',
        helperText: 'Comma-separated allowlist passed to AirConnect -o. HFS MusicBroadcast reports modelNumber 2.4. Leave empty to bridge every UPnP renderer.'
    },
    strictAdapterCheck: {
        type: 'boolean',
        defaultValue: false,
        label: 'Block startup when the adapter name is non-ASCII',
        helperText: 'Off (default): try AirConnect anyway, only log the warning. On: skip startup and report the adapter problem in the status API.'
    },
    bind: {
        type: 'string',
        defaultValue: '',
        label: 'Bind IP/interface (optional)',
        helperText: 'Leave empty to auto-detect the LAN IPv4 address. Do not use 127.0.0.1: AirPlay would only be visible on this PC. Examples: 192.168.1.223 or 192.168.1.223:49153.'
    },
    extraArgs: {
        type: 'string',
        defaultValue: '',
        label: 'Extra AirConnect arguments',
        helperText: 'Optional; appended to the AirConnect command line. Example: -n AudioLab-Borcast (exclude a renderer).'
    },
    openFirewall: {
        type: 'boolean',
        defaultValue: true,
        label: 'Open Windows Firewall automatically',
        helperText: 'Adds an inbound allow rule for airupnp-static.exe so iPhone/iPad can reach it. If HFS is not elevated, Windows shows a UAC prompt once.'
    },
    autoRestart: {
        type: 'boolean',
        defaultValue: true,
        label: 'Restart AirConnect if it exits'
    },
    debug: {
        type: 'boolean',
        defaultValue: false,
        label: 'Debug messages in HFS console (and HFS plugin errors)'
    },
    binaryPath: {
        type: 'string',
        defaultValue: '',
        label: 'airupnp binary path (optional)',
        helperText: 'Optional override. Windows defaults to bin/airupnp-static.exe. Linux/Android defaults to bin/airupnp-<platform>-<arch> (for example bin/airupnp-linux-arm64), then bin/airupnp and /opt/hfs3/bin/airupnp.'
    }
}

exports.init = api => {
    const path = api.require('path')
    const fs = api.require('fs')
    const os = api.require('os')
    const { spawn, execFile } = api.require('child_process')

    const binDir = path.join(__dirname, 'bin')

    function binaryArchMatches(file) {
        try {
            const fd = fs.openSync(file, 'r')
            const head = Buffer.alloc(20)
            fs.readSync(fd, head, 0, head.length, 0)
            fs.closeSync(fd)
            const isMZ = head[0] === 0x4d && head[1] === 0x5a
            const isELF = head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46
            if (process.platform === 'win32') return isMZ
            if (isMZ) return false
            if (!isELF) return true // shell wrapper or unsupported format: let the OS decide
            const bits = head[4] === 2 ? 64 : 32
            const machine = head.readUInt16LE(18)
            const expected = {
                arm64: 183, aarch64: 183,
                x64: 62, x86_64: 62,
                ia32: 3, i386: 3, x86: 3,
                arm: 40,
                riscv64: 243,
                ppc64: 21,
                s390x: 22,
                loong64: 258
            }[process.arch]
            if (expected && machine !== expected) return false
            if (bits === 32 && ['arm64', 'aarch64', 'x64', 'x86_64', 'riscv64', 'ppc64', 's390x', 'loong64'].includes(process.arch)) return false
            return true
        } catch (e) {
            return true
        }
    }

    // Windows: bin/airupnp-static.exe
    // Linux/Android: bin/airupnp-<platform>-<arch>, bin/airupnp-<arch>, bin/airupnp,
    //                then /opt/hfs3/bin/airupnp (Android HFS rootfs)
    function resolveExe() {
        const configured = String(api.getConfig('binaryPath') || '').trim()
        if (configured && fs.existsSync(configured)) return configured

        const candidates = []
        const platform = process.platform
        const arch = process.arch
        if (platform === 'win32') {
            candidates.push(path.join(binDir, 'airupnp-static.exe'))
            candidates.push(path.join(binDir, 'airupnp.exe'))
        } else {
            const platforms = [platform]
            if (platform === 'android') platforms.push('linux')
            const arches = [arch]
            if (arch === 'x64') arches.push('x86_64')
            if (arch === 'arm64') arches.push('aarch64')
            if (arch === 'ia32') arches.push('i386', 'x86')
            for (const p of platforms)
                for (const a of arches)
                    candidates.push(path.join(binDir, 'airupnp-' + p + '-' + a))
            for (const a of arches)
                candidates.push(path.join(binDir, 'airupnp-' + a))
            for (const p of platforms)
                candidates.push(path.join(binDir, 'airupnp-' + p))
            candidates.push(path.join(binDir, 'airupnp'))
            candidates.push('/opt/hfs3/bin/airupnp')
            candidates.push('/usr/local/bin/airupnp')
            candidates.push('/usr/bin/airupnp')
        }
        for (const c of candidates) {
            try {
                if (fs.existsSync(c) && binaryArchMatches(c)) return c
            } catch (e) {}
        }
        return candidates.find(function (c) { try { return fs.existsSync(c) } catch (e) { return false } }) || candidates[0] || ''
    }

    let exePath = resolveExe()
    const storage = api.storageDir || path.join(__dirname, 'storage')
    const airLog = path.join(storage, 'airconnect.log')
    const pluginLog = path.join(storage, 'plugin.log')
    const pidFile = path.join(storage, 'airupnp.pid')
    const FW_RULE = 'HFS AirPlayBridge'
    const DEBUG = api.getConfig('debug') === true

    try { fs.mkdirSync(storage, { recursive: true }) } catch (e) {}

    let child = null
    let generation = 0
    let starting = false
    let stopping = false
    let startedAt = 0
    let lastExit = null
    let lastError = ''
    let lastBind = ''
    let lastIface = ''
    let activeCodec = ''
    let restartTimer = null
    let startupTimer = null
    let restartSoonTimer = null
    let firewallState = 'unknown'
    let firewallTried = false
    let logOffset = 0
    let ssdpConflict = false
    let ssdpWarned = false
    let fixingAdapter = false
    let lastReportedError = ''
    let adapterWarnName = ''

    // ---- logging ---------------------------------------------------------

    function appendPluginLog(text) {
        try {
            if (fs.existsSync(pluginLog) && fs.statSync(pluginLog).size > 2 * 1024 * 1024)
                fs.writeFileSync(pluginLog, '')
            fs.appendFileSync(pluginLog, new Date().toISOString() + ' ' + text + '\n')
        } catch (e) {}
        if (DEBUG) api.log('[AirPlay] ' + text)
    }

    function log(text) {
        appendPluginLog(text)
    }

    function reportError(text) {
        lastError = text
        if (text !== lastReportedError) {
            lastReportedError = text
            log('ERROR ' + text)
        }
        // Keep the HFS admin panel clean by default; enable debug to surface it there too.
        if (DEBUG) {
            try { api.setError(text) } catch (e) {}
        }
    }

    function clearError() {
        lastError = ''
        lastReportedError = ''
        try { api.setError('') } catch (e) {}
    }

    function setFatal(text) {
        reportError(text)
    }

    function tail(file, maxBytes) {
        try {
            if (!fs.existsSync(file)) return ''
            const size = fs.statSync(file).size
            const start = Math.max(0, size - (maxBytes || 8192))
            const fd = fs.openSync(file, 'r')
            const buf = Buffer.alloc(size - start)
            fs.readSync(fd, buf, 0, buf.length, start)
            fs.closeSync(fd)
            return buf.toString('utf8')
        } catch (e) {
            return ''
        }
    }

    function readSince(offset, maxBytes) {
        try {
            const size = fs.statSync(airLog).size
            let start = offset
            if (maxBytes && size - start > maxBytes) start = size - maxBytes
            if (size <= start) return ''
            const fd = fs.openSync(airLog, 'r')
            const buf = Buffer.alloc(size - start)
            fs.readSync(fd, buf, 0, buf.length, start)
            fs.closeSync(fd)
            return buf.toString('utf8')
        } catch (e) {
            return ''
        }
    }

    function splitArgs(value) {
        const out = []
        const re = /"([^"]*)"|'([^']*)'|(\S+)/g
        let m
        while ((m = re.exec(String(value || '')))) {
            out.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]))
        }
        return out
    }

    // ---- network selection ----------------------------------------------

    function isAscii(value) {
        return /^[\x20-\x7e]+$/.test(String(value || ''))
    }

    function ipScore(ip) {
        if (/^192\.168\./.test(ip)) return 30
        if (/^10\./.test(ip)) return 20
        if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 20
        if (/^169\.254\./.test(ip)) return -1
        return 10
    }

    function lanCandidates() {
        const out = []
        let ifaces = {}
        try { ifaces = os.networkInterfaces() } catch (e) { return out }
        for (const name of Object.keys(ifaces)) {
            for (const addr of (ifaces[name] || [])) {
                if (addr.internal) continue
                if (String(addr.family) !== 'IPv4' && addr.family !== 4) continue
                if (!addr.address || ipScore(addr.address) < 0) continue
                out.push({ name: name, address: addr.address, score: ipScore(addr.address) })
            }
        }
        out.sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name) })
        return out
    }

    function chosenBind() {
        const configured = String(api.getConfig('bind') || '').trim()
        if (configured) return configured
        const first = lanCandidates()[0]
        return first ? first.address : ''
    }

    function adapterForBind(bind) {
        const host = String(bind || '').split(':')[0].trim()
        if (!host) return null
        const list = lanCandidates()
        for (const item of list) {
            if (item.address === host || item.name.toLowerCase() === host.toLowerCase()) return item
        }
        return null
    }

    function isLoopbackBind(bind) {
        const host = String(bind || '').split(':')[0].trim()
        return host === '127.0.0.1' || host === 'localhost'
    }

    // ---- firewall --------------------------------------------------------

    function isWindows() {
        return process.platform === 'win32'
    }

    function runNetsh(args, timeout) {
        return new Promise(function (resolve) {
            try {
                execFile('netsh', args, { windowsHide: true, timeout: timeout || 20000 }, function (err, stdout, stderr) {
                    resolve({ err: err, out: String(stdout || ''), errText: String(stderr || '') })
                })
            } catch (e) {
                resolve({ err: e, out: '', errText: String(e && e.message ? e.message : e) })
            }
        })
    }

    async function firewallRuleExists() {
        const r = await runNetsh(['advfirewall', 'firewall', 'show', 'rule', 'name=' + FW_RULE], 10000)
        return !r.err && r.out.toLowerCase().indexOf(FW_RULE.toLowerCase()) >= 0
    }

    async function elevateFirewallAdd() {
        const program = exePath.replace(/'/g, "''")
        const script = "Start-Process -FilePath netsh.exe -ArgumentList @(" +
            "'advfirewall','firewall','add','rule','name=" + FW_RULE.replace(/'/g, "''") + "'," +
            "'dir=in','action=allow','program=" + program + "','enable=yes','profile=any') " +
            "-Verb RunAs -Wait -WindowStyle Hidden"
        return new Promise(function (resolve) {
            try {
                execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
                    { windowsHide: true, timeout: 90000 },
                    function (err) { resolve(!err) })
            } catch (e) {
                resolve(false)
            }
        })
    }

    async function ensureFirewall() {        if (!isWindows() || api.getConfig('openFirewall') === false) {
            firewallState = isWindows() ? 'disabled' : 'n/a'
            return
        }
        if (firewallTried) return
        firewallTried = true
        try {
            if (await firewallRuleExists()) {
                firewallState = 'ok'
                return
            }
            const r = await runNetsh(['advfirewall', 'firewall', 'add', 'rule',
                'name=' + FW_RULE, 'dir=in', 'action=allow',
                'program=' + exePath, 'enable=yes', 'profile=any'])
            if (!r.err && await firewallRuleExists()) {
                firewallState = 'ok'
                log('firewall rule added for ' + exePath)
                return
            }
            log('firewall add failed: ' + (r.errText || r.out || 'unknown error'))
            firewallState = 'needs-admin'
            if (await elevateFirewallAdd() && await firewallRuleExists()) {
                firewallState = 'ok'
                log('firewall rule added after elevation')
            }
        } catch (e) {
            firewallState = 'error'
            log('firewall check failed: ' + (e && e.message ? e.message : e))
        }
    }

    // ---- SSDP conflict check --------------------------------------------

    async function checkSsdpOwners() {
        if (!isWindows()) return
        try {
            const out = await new Promise(function (resolve) {
                execFile('netstat', ['-ano', '-p', 'UDP'], { windowsHide: true, timeout: 5000 },
                    function (err, stdout) { resolve(String(stdout || '')) })
            })
            let mine = false
            for (const line of out.split(/\r?\n/)) {
                const m = /^\s*UDP\s+\S+:1900\s+\S+\s+(\d+)\s*$/i.exec(line)
                if (m && Number(m[1]) === process.pid) mine = true
            }
            if (mine !== ssdpConflict) {
                ssdpConflict = mine
                if (mine) log('WARNING local MusicBroadcast DLNA is also using UDP 1900; remote renderer discovery may be unreliable')
            }
            if (mine && !ssdpWarned) {
                ssdpWarned = true
            }
        } catch (e) {}
    }

    // ---- one-click adapter rename ---------------------------------------

    function fixAdapterName() {
        return new Promise(function (resolve) {
            if (!isWindows()) return resolve({ success: false, error: 'Windows only' })
            const bind = chosenBind()
            const ip = String(bind || '').split(':')[0].trim()
            if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip))
                return resolve({ success: false, error: 'Bind is not an IPv4 address: ' + bind })
            const script = [
                "$ErrorActionPreference='Stop'",
                "$ip='" + ip + "'",
                "$target = Get-NetAdapter | Where-Object Status -eq 'Up' | Where-Object { (Get-NetIPAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress -contains $ip } | Select-Object -First 1",
                "if (-not $target) { throw \"No active network adapter with IP $ip\" }",
                "if ($target.Name -match '^[\\x20-\\x7E]+$') { Write-Output ('already ASCII: ' + $target.Name); return }",
                "$new = 'LAN'; $i = 2",
                "while (Get-NetAdapter -Name $new -ErrorAction SilentlyContinue) { $new = \"LAN $i\"; $i++ }",
                "Rename-NetAdapter -Name $target.Name -NewName $new -Confirm:$false",
                "Write-Output ($target.Name + ' -> ' + $new)"
            ].join('; ')
            try {
                execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
                    { windowsHide: true, timeout: 30000 },
                    function (err, stdout, stderr) {
                        resolve({
                            success: !err,
                            output: String(stdout || '').trim(),
                            error: err ? String(stderr || err.message || err).trim() : ''
                        })
                    })
            } catch (e) {
                resolve({ success: false, error: String(e && e.message ? e.message : e) })
            }
        })
    }

    // ---- AirConnect process ---------------------------------------------

    function taskkill(pid) {
        return new Promise(function (resolve) {
            if (!isWindows()) {
                try { process.kill(pid, 'SIGKILL') } catch (e) {}
                return resolve()
            }
            try {
                execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 },
                    function () { resolve() })
            } catch (e) {
                resolve()
            }
        })
    }

    function pidExists(pid) {
        try {
            process.kill(pid, 0)
            return true
        } catch (e) {
            return e && e.code === 'EPERM'
        }
    }

    function stalePid() {
        try {
            const pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10)
            return pid > 0 ? pid : 0
        } catch (e) {
            return 0
        }
    }

    async function killStale() {
        const pid = stalePid()
        if (pid && pidExists(pid)) {
            if (!isWindows()) {
                // on Linux/Android: only kill it when the command line really is airupnp
                let cmd = ''
                try { cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8') } catch (e) {}
                if (/airupnp/i.test(cmd)) {
                    try { process.kill(pid, 'SIGKILL') } catch (e) {}
                    log('removed stale airupnp instance pid=' + pid)
                }
            } else {
                await new Promise(function (resolve) {
                    execFile('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 },
                        function (err, stdout) {
                            if (!err && /airupnp-static/i.test(String(stdout || ''))) {
                                taskkill(pid).then(resolve)
                            } else {
                                resolve()
                            }
                        })
                })
                log('removed stale airupnp instance pid=' + pid)
            }
        }
        try { fs.unlinkSync(pidFile) } catch (e) {}
    }

    function explainFailure(logText) {
        if (/-121/.test(logText)) {
            const iface = lastIface || 'unknown'
            return 'AirConnect cannot use network adapter "' + iface + '" (UPnP init -121). ' +
                'On Windows this is usually caused by a non-ASCII adapter name; rename it to an ASCII name (for example "Ethernet 2") in Windows network settings, then restart HFS.'
        }
        if (/-203|-208/.test(logText)) {
            return 'AirConnect could not bind a port. Another UPnP/DLNA program (Windows SSDP service, another AirConnect, or HFS MusicBroadcast DLNA) may be using UDP 1900. Stop it or set a different bind address.'
        }
        if (/Cannot load SSL/i.test(logText)) {
            return 'AirConnect could not load its SSL libraries. Install the Microsoft Visual C++ 2015-2022 x86 redistributable.'
        }
        if (/Starting pico HTTP server/i.test(logText)) {
            return 'AirConnect stopped unexpectedly. See storage/airconnect.log for details.'
        }
        return 'AirConnect exited before it became ready. See storage/airconnect.log for details.'
    }

    function parseRenderers(logText) {
        const result = []
        const re = /adding renderer \(([^)]+)\)/g
        let m
        while ((m = re.exec(logText))) {
            if (result.indexOf(m[1]) < 0) result.push(m[1])
        }
        return result
    }

    function verifyStartup(gen) {
        if (gen !== generation || !child) return
        const text = readSince(logOffset, 65536)
        if (/Cannot start/i.test(text) || /failed:\s*-121/i.test(text) || /failed:\s*-203/i.test(text)) {
            reportError(explainFailure(text))
            return
        }
        if (/Starting pico HTTP server/i.test(text)) {
            clearError()
            const devices = parseRenderers(text)
            log('AirConnect ready on ' + lastBind + (devices.length ? '; renderers: ' + devices.join(', ') : ''))
        }
    }

    async function start() {
        if (child || starting || stopping) return
        starting = true
        const myGen = generation
        try {
            exePath = resolveExe()
            if (!fs.existsSync(exePath)) {
                setFatal('airupnp binary not found: ' + exePath)
                return
            }
            if (!isWindows()) {
                try { fs.chmodSync(exePath, 0o755) } catch (e) {}
            }
            const bind = chosenBind()
            if (!bind) {
                lastError = 'No LAN IPv4 address found. Connect this PC to the LAN, or set "Bind IP/interface" explicitly.'
                log('ERROR ' + lastError)
                scheduleRestart(30000)
                return
            }
            const adapter = adapterForBind(bind)
            lastBind = bind
            lastIface = adapter ? adapter.name : bind
            if (adapter && !isAscii(adapter.name)) {
                const warning = 'Windows network adapter "' + adapter.name + '" has a non-ASCII name; AirConnect/libupnp may reject it with -121. ' +
                    'If no AirPlay device appears, open /~/api/airplay/fix-adapter?confirm=1 as HFS admin, or rename it to ASCII.'
                if (adapterWarnName !== adapter.name) {
                    adapterWarnName = adapter.name
                    log('WARNING ' + warning)
                }
                if (api.getConfig('strictAdapterCheck') === true) {
                    reportError(warning)
                    scheduleRestart(30000)
                    return
                }
                // Default: try anyway. Some builds/hosts tolerate the name; if
                // AirConnect fails, the error stays in the status API/log only.
            }
            if (isLoopbackBind(bind)) {
                lastError = 'Bind is loopback (' + bind + '); AirPlay devices on the LAN will not see this bridge. Remove the bind value to use the LAN address.'
                log('WARNING ' + lastError)
            }

            await killStale()
            if (myGen !== generation || stopping) return

            try {
                if (fs.existsSync(airLog) && fs.statSync(airLog).size > 5 * 1024 * 1024)
                    fs.writeFileSync(airLog, '')
            } catch (e) {}
            try { logOffset = fs.existsSync(airLog) ? fs.statSync(airLog).size : 0 } catch (e) { logOffset = 0 }

            const nameFormat = String(api.getConfig('nameFormat') || '%s')
            let codec = String(api.getConfig('codec') || 'wav')
            const metadataEnabled = api.getConfig('metadata') !== false
            if (metadataEnabled && !/^(mp3|aac)/i.test(codec)) {
                codec = 'mp3:320'
                log('metadata requires MP3/AAC codec; using mp3:320')
            }
            const onlyModels = String(api.getConfig('onlyModels') || '').trim()
            const extra = splitArgs(api.getConfig('extraArgs') || '')
            const airConfig = path.join(storage, 'airconnect.xml')
            const escapeXml = function(value) {
                return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            }
            const configXml = '<?xml version="1.0"?><airupnp><common>' +
                '<enabled>1</enabled>' +
                '<http_length>-1</http_length>' +
                '<stream_type>broadcast</stream_type>' +
                '<upnp_max>1</upnp_max>' +
                '<codec>' + escapeXml(codec) + '</codec>' +
                '<metadata>' + (metadataEnabled ? '1' : '0') + '</metadata>' +
                '<flush>1</flush>' +
                '<drift>0</drift>' +
                '</common></airupnp>'
            try { fs.writeFileSync(airConfig, configXml, 'utf8') } catch (e) {}
            const args = ['-Z', '-c', codec, '-g', '-1', '-N', nameFormat, '-f', airLog, '-p', pidFile, '-x', airConfig]
            activeCodec = codec
            if (onlyModels) args.push('-o', onlyModels)
            if (bind) args.push('-b', bind)
            if (extra.length) args.push(...extra)

            log('starting: ' + exePath + ' ' + args.join(' '))
            const gen = ++generation
            try {
                child = spawn(exePath, args, {
                    cwd: binDir,
                    windowsHide: true,
                    stdio: 'ignore'
                })
            } catch (e) {
                child = null
                setFatal('spawn failed: ' + (e && e.message ? e.message : e))
                return
            }
            startedAt = Date.now()
            clearError()
            lastExit = null

            child.on('error', function (e) {
                log('process error: ' + (e && e.message ? e.message : e))
                if (gen === generation) {
                    child = null
                    startedAt = 0
                    setFatal('Cannot start AirConnect: ' + (e && e.message ? e.message : e))
                }
            })
            child.on('exit', function (code, signal) {
                if (gen !== generation) return
                child = null
                startedAt = 0
                lastExit = { code: code, signal: signal, at: Date.now() }
                const text = readSince(logOffset, 65536)
                if (code !== 0) reportError(explainFailure(text))
                log('exited code=' + code + ' signal=' + (signal || '') + (lastError ? ' (' + lastError + ')' : ''))
                if (!stopping && api.getConfig('autoRestart') !== false)
                    scheduleRestart(15000)
            })

            if (startupTimer) clearTimeout(startupTimer)
            startupTimer = api.setTimeout(function () { startupTimer = null; verifyStartup(gen) }, 2500)

            if (api.getConfig('openFirewall') !== false) {
                ensureFirewall().catch(function () {})
            }
        } finally {
            starting = false
        }
    }

    function scheduleRestart(delay) {
        if (stopping || restartTimer) return
        restartTimer = api.setTimeout(function () {
            restartTimer = null
            start()
        }, delay || 15000)
    }

    async function stop() {
        stopping = true
        generation++
        if (restartTimer) { clearTimeout(restartTimer); restartTimer = null }
        if (startupTimer) { clearTimeout(startupTimer); startupTimer = null }
        if (restartSoonTimer) { clearTimeout(restartSoonTimer); restartSoonTimer = null }
        const proc = child
        child = null
        startedAt = 0
        if (proc && proc.pid) {
            log('stopping pid=' + proc.pid)
            await taskkill(proc.pid)
        } else if (isWindows()) {
            const pid = stalePid()
            if (pid && pidExists(pid)) await taskkill(pid)
        }
        try { fs.unlinkSync(pidFile) } catch (e) {}
        stopping = false
    }

    function restartSoon() {
        if (restartSoonTimer) clearTimeout(restartSoonTimer)
        restartSoonTimer = api.setTimeout(async function () {
            restartSoonTimer = null
            log('restarting for config change')
            await stop()
            await start()
        }, 1200)
    }

    // ---- status ----------------------------------------------------------

    function status() {
        const text = logOffset ? readSince(logOffset, 65536) : tail(airLog, 16384)
        const renderers = parseRenderers(text)
        const nameFormat = String(api.getConfig('nameFormat') || '%s')
        return {
            running: !!child,
            pid: child ? child.pid : null,
            bind: lastBind,
            interface: lastIface,
            codec: activeCodec || String(api.getConfig('codec') || 'wav'),
            metadata: api.getConfig('metadata') !== false,
            modelFilter: String(api.getConfig('onlyModels') || '').trim() || null,
            firewall: firewallState,
            ssdpConflict: ssdpConflict,
            warning: ssdpConflict ? 'Local MusicBroadcast DLNA is also using UDP 1900. Remote renderers may appear/disappear; if the other broadcast is missing, disable MusicBroadcast → Enable DLNA Cast Receiver on this bridge host.' : null,
            startedAt: startedAt || null,
            uptime: child && startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
            lastError: lastError || null,
            lastExit: lastExit,
            renderers: renderers,
            airplayDevices: renderers.map(function (r) { return nameFormat.replace(/%s/g, r) }),
            platform: process.platform,
            arch: process.arch,
            exe: exePath,
            logFile: airLog,
            logTail: text.length > 8192 ? text.slice(-8192) : text
        }
    }

    function isAdmin(ctx) {
        let username = ''
        try { username = api.getCurrentUsername(ctx) } catch (e) {}
        if (!username) return false
        if (username === 'admin') return true
        try { return !!(api.getAccount(username) && api.getAccount(username).admin) } catch (e) { return false }
    }

    // Legacy versions stored enabled:false; that key no longer exists and must not block startup.
    try {
        if (api.getConfig('enabled') !== undefined) {
            api.setConfig('enabled', null)
            log('removed legacy "enabled" setting; HFS plugin switch now controls the bridge')
        }
    } catch (e) {}

    // One-time migration: old v1.8 default was mp3:320 + metadata=true.
    // v2.1 defaults to WAV (highest quality) with metadata off.
    try {
        const defaultsMarker = path.join(storage, 'defaults-version')
        let seenDefaults = ''
        try { seenDefaults = fs.readFileSync(defaultsMarker, 'utf8').trim() } catch (e) {}
        if (!seenDefaults) {
            if (api.getConfig('codec') === 'mp3:320' && api.getConfig('metadata') === true) {
                try { api.setConfig('codec', null) } catch (e) {}
                try { api.setConfig('metadata', null) } catch (e) {}
                log('migrated old mp3:320 + metadata defaults to WAV + metadata off')
            }
            try { fs.writeFileSync(defaultsMarker, '2.1') } catch (e) {}
        }
    } catch (e) {}

    // ---- config changes --------------------------------------------------

    let firstConfig = true
    api.subscribeConfig(['bind', 'nameFormat', 'codec', 'metadata', 'onlyModels', 'extraArgs', 'binaryPath'], function () {
        if (firstConfig) { firstConfig = false; return }
        restartSoon()
    })

    // ---- start -----------------------------------------------------------

    // Clear any error left by a previous plugin version; normal adapter/UPnP
    // problems are reported in plugin.log and the status API only.
    try { api.setError('') } catch (e) {}

    api.setTimeout(function () {
        start()
    }, 1200)

    api.setTimeout(function () { checkSsdpOwners() }, 3000)
    api.setInterval(function () { checkSsdpOwners() }, 15000)

    return {
        async middleware(ctx) {
            if (ctx.path === '/~/api/airplay/fix-adapter') {
                if (!isAdmin(ctx)) {
                    ctx.status = 403
                    ctx.body = { error: 'Admin required' }
                    return
                }
                if (!isWindows()) {
                    ctx.status = 400
                    ctx.body = { error: 'fix-adapter is Windows-only. On Linux/Android use binaryPath or an ASCII interface name.' }
                    return
                }
                if (ctx.method === 'GET' && ctx.query.confirm !== '1') {
                    ctx.status = 400
                    ctx.body = { error: 'Open this URL with ?confirm=1 to rename the active non-ASCII network adapter to an ASCII name.' }
                    return
                }
                if (fixingAdapter) {
                    ctx.status = 409
                    ctx.body = { error: 'Adapter fix already in progress' }
                    return
                }
                fixingAdapter = true
                try {
                    const result = await fixAdapterName()
                    log('fix-adapter: ' + JSON.stringify(result))
                    if (result.success) {
                        await new Promise(function (resolve) { setTimeout(resolve, 4000) })
                        await stop()
                        await start()
                        result.status = status()
                    }
                    ctx.status = result.success ? 200 : 500
                    ctx.body = result
                } finally {
                    fixingAdapter = false
                }
                return
            }
            if (ctx.path === '/~/api/airplay/status' && ctx.method === 'GET') {
                if (!isAdmin(ctx)) {
                    ctx.status = 403
                    ctx.body = { error: 'Admin required' }
                    return
                }
                ctx.status = 200
                ctx.body = status()
                return
            }
            if (ctx.path === '/~/api/airplay/restart' && ctx.method === 'POST') {
                if (!isAdmin(ctx)) {
                    ctx.status = 403
                    ctx.body = { error: 'Admin required' }
                    return
                }
                await stop()
                await start()
                ctx.status = 200
                ctx.body = status()
                return
            }
            if (ctx.path === '/~/api/airplay/stop' && ctx.method === 'POST') {
                if (!isAdmin(ctx)) {
                    ctx.status = 403
                    ctx.body = { error: 'Admin required' }
                    return
                }
                await stop()
                ctx.status = 200
                ctx.body = status()
                return
            }
            if (ctx.path === '/~/api/airplay/start' && ctx.method === 'POST') {
                if (!isAdmin(ctx)) {
                    ctx.status = 403
                    ctx.body = { error: 'Admin required' }
                    return
                }
                await start()
                ctx.status = 200
                ctx.body = status()
                return
            }
        },
        async unload() {
            log('plugin unload')
            await stop()
        }
    }
}

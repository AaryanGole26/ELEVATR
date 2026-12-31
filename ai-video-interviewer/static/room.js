/* The candidate's side of the interview room. The server decides everything that matters: which
   question is next, how long is left, and when the room locks. This page only shows and collects. */
(() => {
    const page = window.ELEVATR_ROOM;
    const $ = (id) => document.getElementById(id);
    const show = (id, visible) => { $(id).hidden = !visible; };

    if (page.state === 'practice') return setUpPractice();
    if (page.state !== 'ready') return undefined;

    const AWAY_GRACE_MS = 2500;
    const CHECK_EVERY_MS = 4000;
    const NOTE_COOLDOWN_MS = 60000;
    const KEEP_AWAKE_MS = 4 * 60 * 1000;
    const MAX_ANSWER_MS = 4 * 60 * 1000;

    let connection = '';
    let state = null; // the last snapshot from the server
    let live = false;
    let mode = 'speak'; // or 'type'
    let sending = false;
    let deadline = 0;
    let stream = null;
    let clock = null;
    let checks = null;
    let awake = null;

    // ── Talking to the server ────────────────────────────────────────────────

    class RoomError extends Error {
        constructor(message, code) { super(message); this.code = code; }
    }

    const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

    function banner(text) {
        $('banner').textContent = text || '';
        show('banner', Boolean(text));
    }

    /** Retries dropped connections. Every call is safe to repeat: answers carry their question number. */
    async function call(path, body, { patient = true } = {}) {
        for (let attempt = 0; ; attempt += 1) {
            let response = null;
            try {
                response = await fetch(path, body instanceof FormData
                    ? { method: 'POST', body }
                    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            } catch {
                // Offline or the server is restarting: handled below, with the retry.
            }
            if (response && response.status < 500) {
                banner('');
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new RoomError(data.error || 'Something went wrong. Please try again.', data.code);
                return data;
            }
            if (!patient || attempt >= 8) {
                banner('');
                const data = response ? await response.json().catch(() => ({})) : {};
                throw new RoomError(data.error || 'We lost the connection. Your earlier answers are saved. Check your internet, then try again.', data.code);
            }
            banner('Connection lost. Trying again, and nothing you have said is lost.');
            await wait(Math.min(8000, 800 * 2 ** attempt));
        }
    }

    const inRoom = (extra) => ({ room_id: page.room_id, connection, ...extra });

    function handleRoomError(error) {
        if (error.code === 'ended') { closeDoors('This interview is finished', 'The room is locked and your answers are with the hiring team. You can close this tab.'); return true; }
        if (error.code === 'taken_over') { takenOver(); return true; }
        if (error.code === 'missing') { closeDoors("This room isn't here any more", 'Open it again from the link in your email.'); return true; }
        return false;
    }

    // ── Camera and microphone ────────────────────────────────────────────────

    let audioContext = null;
    let meterSource = null;
    let analyser = null;

    async function openDevices(cameraId, microphoneId) {
        stream?.getTracks().forEach((track) => track.stop());
        const video = { width: { ideal: 1280 }, height: { ideal: 720 }, ...(cameraId ? { deviceId: { exact: cameraId } } : { facingMode: 'user' }) };
        const audio = { echoCancellation: true, noiseSuppression: true, ...(microphoneId ? { deviceId: { exact: microphoneId } } : {}) };
        try {
            stream = await navigator.mediaDevices.getUserMedia({ video, audio });
        } catch (error) {
            // A missing microphone isn't fatal, because answers can be typed.
            if (error.name === 'NotAllowedError' || cameraId || microphoneId) throw error;
            stream = await navigator.mediaDevices.getUserMedia({ video });
            mode = 'type';
        }
        for (const id of ['preview-video', 'self-video']) $(id).srcObject = stream;
        watchMicrophone();
        const devices = await navigator.mediaDevices.enumerateDevices();
        fillDevices('camera', devices.filter((device) => device.kind === 'videoinput'), stream.getVideoTracks()[0]);
        fillDevices('microphone', devices.filter((device) => device.kind === 'audioinput'), stream.getAudioTracks()[0]);
    }

    function fillDevices(id, devices, track) {
        const current = track?.getSettings().deviceId;
        $(id).replaceChildren(...devices.map((device, index) => {
            const option = new Option(device.label || `${id === 'camera' ? 'Camera' : 'Microphone'} ${index + 1}`, device.deviceId);
            option.selected = device.deviceId === current;
            return option;
        }));
        if (!devices.length) $(id).replaceChildren(new Option('None found', ''));
        $(id).disabled = devices.length < 2;
    }

    function watchMicrophone() {
        meterSource?.disconnect();
        if (!stream.getAudioTracks().length) {
            $('mic-note').textContent = "We can't find a microphone. You can still type your answers.";
            return;
        }
        audioContext ??= new AudioContext();
        meterSource = audioContext.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
        if (!analyser) {
            analyser = audioContext.createAnalyser();
            analyser.fftSize = 1024;
            const samples = new Uint8Array(analyser.fftSize);
            const draw = () => {
                analyser.getByteTimeDomainData(samples);
                let sum = 0;
                for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
                const level = Math.min(1, Math.sqrt(sum / samples.length) * 6);
                for (const id of ['mic-level', 'live-level']) $(id).style.transform = `scaleX(${level.toFixed(2)})`;
                requestAnimationFrame(draw);
            };
            requestAnimationFrame(draw);
        }
        meterSource.connect(analyser);
    }

    async function setUpLobby() {
        if (!navigator.mediaDevices?.getUserMedia) {
            return lobbyError("This browser can't use your camera here. Open the link in a recent version of Chrome or Edge on a computer.");
        }
        try {
            await openDevices();
            show('preview-note', false);
            show('lobby-error', false);
            $('start').disabled = false;
        } catch (error) {
            const reason = {
                NotAllowedError: 'Your browser is blocking the camera and microphone. Click the camera icon in the address bar, allow both, then reload this page.',
                NotFoundError: "We can't find a camera. Plug one in and reload, or go back to your interview page and choose to answer in writing.",
                NotReadableError: 'Another app is using your camera. Close it (Zoom, Teams or Meet, for example), then reload this page.',
            }[error.name];
            lobbyError(reason || "We couldn't open your camera. Reload this page to try again.");
        }
        return undefined;
    }

    function lobbyError(text) {
        $('lobby-error').textContent = text;
        show('lobby-error', true);
        $('preview-note').textContent = 'No picture yet';
    }

    for (const id of ['camera', 'microphone']) {
        $(id).addEventListener('change', () => {
            openDevices($('camera').value, $('microphone').value).catch(() => lobbyError("We couldn't switch to that device. Pick another one."));
        });
    }

    // ── Starting and rejoining ───────────────────────────────────────────────

    let fullscreenGranted = false;
    async function enterFullscreen() {
        // Not every device has it, and an interview shouldn't depend on it.
        if (page.practice || !document.documentElement.requestFullscreen) return;
        await document.documentElement.requestFullscreen().catch(() => undefined);
        // If the browser refuses, being outside full screen can't count against the candidate.
        fullscreenGranted = Boolean(document.fullscreenElement);
    }

    async function join() {
        await enterFullscreen();
        audioContext?.resume().catch(() => undefined);
        const label = $('start').textContent;
        $('start').disabled = true;
        $('start').textContent = 'Getting your first question';
        show('lobby-error', false);
        try {
            const data = await call('/join', { room_id: page.room_id }, { patient: false });
            connection = data.connection;
            show('lobby', false);
            show('room', true);
            show('time', true);
            live = true;
            hideCover();
            clock = clock || setInterval(tick, 500);
            checks = checks || setInterval(checkCamera, CHECK_EVERY_MS);
            // Hosts put an idle server to sleep, even while someone is thinking about a long answer.
            awake = awake || setInterval(() => { fetch('/health').catch(() => undefined); }, KEEP_AWAKE_MS);
            render(data, true);
        } catch (error) {
            if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
            if (!handleRoomError(error)) lobbyError(error.message);
        } finally {
            $('start').textContent = label;
            $('start').disabled = false;
        }
    }
    $('start').addEventListener('click', join);

    function takenOver() {
        stopListening();
        cover('Open in another window', "This interview moved to a newer tab or device, so this one is paused. You can bring it back here.", 'Continue here', async () => { await join(); });
    }

    // ── The conversation ─────────────────────────────────────────────────────

    function render(snapshot, speak) {
        state = snapshot;
        deadline = Date.now() + snapshot.remaining_seconds * 1000;
        if (snapshot.ended) return finished(snapshot.end_reason);

        const question = [...snapshot.turns].reverse().find((turn) => turn.role === 'interviewer');
        $('question').textContent = question ? question.text : '';
        $('progress').textContent = `Question ${snapshot.question} of ${snapshot.max_questions}`;
        $('progress-bars').replaceChildren(...Array.from({ length: snapshot.max_questions }, (_, index) => {
            const bar = document.createElement('i');
            if (index + 1 < snapshot.question) bar.dataset.on = '';
            if (index + 1 === snapshot.question) bar.dataset.here = '';
            return bar;
        }));
        if (speak) {
            $('typed').value = '';
            answerError('');
            ask();
        }
        return undefined;
    }

    let voice = null;

    function stopVoice() {
        voice?.pause();
        voice = null;
        window.speechSynthesis?.cancel();
        delete $('voice').dataset.on;
    }

    /** Reads the question aloud, then opens the microphone. The question is on screen throughout. */
    let askRun = 0;
    async function ask() {
        askRun += 1;
        const run = askRun;
        stopListening();
        stopVoice();
        updateControls();
        $('status').textContent = 'The interviewer is asking';
        $('voice').dataset.on = '';
        const number = state.question;
        const text = $('question').textContent;
        await playRecording(`/speech/${page.room_id}/${number}?connection=${connection}`).catch(() => speakInBrowser(text));
        // Skipped if the candidate has moved on: replayed the question, or already sent an answer.
        if (!live || sending || run !== askRun) return;
        delete $('voice').dataset.on;
        if (mode === 'speak') listen();
        else $('status').textContent = 'Type your answer. Take your time.';
    }

    function playRecording(url) {
        return new Promise((resolve, reject) => {
            const audio = new Audio(url);
            voice = audio;
            audio.onended = resolve;
            audio.onpause = resolve;
            audio.onerror = () => reject(new Error('No recording'));
            audio.play().catch(reject);
        });
    }

    function speakInBrowser(text) {
        return new Promise((resolve) => {
            if (!window.speechSynthesis || !window.speechSynthesis.getVoices().length) { resolve(); return; }
            const speech = new SpeechSynthesisUtterance(text);
            speech.lang = 'en';
            speech.onend = resolve;
            speech.onerror = resolve;
            // Some browsers never report the end of speech, so don't wait on it forever.
            setTimeout(resolve, 3000 + text.length * 90);
            window.speechSynthesis.speak(speech);
        });
    }

    // Listening. Live captions where the browser has them, otherwise a recording sent for transcription.
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let captions = Boolean(Recognition);
    let recognizer = null;
    let recorder = null;
    let listening = false;
    let heard = '';
    let pending = '';
    let answerTimer = null;

    const spoken = () => `${heard} ${pending}`.replace(/\s+/g, ' ').trim();

    function listen() {
        if (!live || listening) return;
        if (!stream?.getAudioTracks().length) { setMode('type'); return; }
        listening = true;
        heard = '';
        pending = '';
        $('caption').textContent = '';
        show('caption', false);
        $('status').textContent = 'Your turn. Press Send answer when you have finished.';
        answerTimer = setTimeout(() => {
            if (listening) $('status').textContent = 'You have been talking for a while. Send your answer when you reach a good place to stop.';
        }, MAX_ANSWER_MS);
        if (captions) startCaptions();
        else startRecorder();
        updateControls();
    }

    function startCaptions() {
        recognizer = new Recognition();
        recognizer.lang = /^en/.test(navigator.language) ? navigator.language : 'en-US';
        recognizer.continuous = true;
        recognizer.interimResults = true;
        recognizer.onresult = (event) => {
            pending = '';
            for (let index = event.resultIndex; index < event.results.length; index += 1) {
                const text = event.results[index][0].transcript;
                if (event.results[index].isFinal) heard += ` ${text}`;
                else pending += ` ${text}`;
            }
            $('caption').textContent = spoken();
            show('caption', Boolean(spoken()));
            $('caption').scrollTop = $('caption').scrollHeight;
        };
        recognizer.onerror = (event) => {
            // These mean captions will never work here. Silence and short drops are handled by onend.
            if (['network', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'not-allowed'].includes(event.error)) {
                captions = false;
            }
        };
        recognizer.onend = () => {
            heard = spoken();
            pending = '';
            if (!listening) return;
            // Browsers stop recognition after a pause or about a minute. Carry on until the candidate is done.
            if (captions) setTimeout(() => listening && captions && startRecognizer(), 150);
            else startRecorder();
        };
        startRecognizer();
    }

    function startRecognizer() {
        try { recognizer.start(); } catch { /* Already running. */ }
    }

    function startRecorder() {
        const chunks = [];
        recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()));
        recorder.chunks = chunks;
        recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
        recorder.start(1000);
        $('status').textContent = 'Recording. Press Send answer when you have finished.';
    }

    /** Stops listening and returns what was said. */
    async function collect() {
        if (!listening) return '';
        listening = false;
        clearTimeout(answerTimer);
        if (recorder) {
            const done = new Promise((resolve) => { recorder.onstop = resolve; });
            recorder.stop();
            await done;
            const audio = new Blob(recorder.chunks, { type: recorder.mimeType });
            recorder = null;
            const form = new FormData();
            Object.entries(inRoom()).forEach(([key, value]) => form.append(key, value));
            form.append('audio', audio, 'answer.webm');
            const { text } = await call('/answer-audio', form);
            // Captions may have caught the start before they failed.
            return `${spoken()} ${text}`.trim();
        }
        await new Promise((resolve) => {
            const finish = recognizer.onend;
            recognizer.onend = () => { finish(); resolve(); };
            recognizer.stop();
            setTimeout(resolve, 1500);
        });
        return spoken();
    }

    function stopListening() {
        listening = false;
        clearTimeout(answerTimer);
        if (recognizer) { recognizer.onend = null; recognizer.abort(); recognizer = null; }
        if (recorder) { recorder.onstop = null; if (recorder.state !== 'inactive') recorder.stop(); recorder = null; }
        show('caption', false);
    }

    function setMode(next) {
        mode = next;
        show('typing', mode === 'type');
        updateControls();
        if (mode === 'type') {
            $('status').textContent = $('typed').value ? 'Fix anything we misheard, then send it.' : 'Type your answer. Take your time.';
            $('typed').focus();
        }
    }

    function updateControls() {
        show('typing', mode === 'type');
        const canSpeak = Boolean(stream?.getAudioTracks().length);
        $('switch').textContent = mode === 'type' ? 'Speak instead' : listening ? 'Check it as text' : 'Type instead';
        show('switch', mode === 'speak' || canSpeak);
        $('send').disabled = sending || (mode === 'speak' && !listening);
        $('switch').disabled = sending;
        $('replay').disabled = sending;
        $('typed').disabled = sending;
    }

    function answerError(text) {
        $('answer-error').textContent = text;
        show('answer-error', Boolean(text));
    }

    async function send() {
        if (!live || sending) return;
        sending = true;
        answerError('');
        stopVoice();
        updateControls();
        $('status').textContent = 'Sending your answer';
        try {
            const text = mode === 'type' ? $('typed').value.trim() : await collect();
            if (!text) throw new RoomError(mode === 'type' ? 'Write an answer first.' : "We didn't hear anything. Try again, or type your answer.", 'empty');
            // Kept in the box until the server has it, so a failure never loses the answer.
            $('typed').value = text;
            const snapshot = await call('/answer', inRoom({ question: state.question, text }));
            sending = false;
            render(snapshot, true);
        } catch (error) {
            sending = false;
            if (handleRoomError(error) || !live) return;
            answerError(error.message);
            if ($('typed').value.trim()) setMode('type');
            else if (mode === 'speak') { stopListening(); listen(); }
            updateControls();
        }
    }

    $('send').addEventListener('click', send);
    $('typed').addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send(); }
    });
    $('typed').addEventListener('paste', () => note('pasted'));
    $('replay').addEventListener('click', () => ask());
    $('switch').addEventListener('click', async () => {
        answerError('');
        if (mode === 'type') { setMode('speak'); stopVoice(); listen(); return; }
        stopVoice();
        if (listening) {
            sending = true;
            updateControls();
            $('status').textContent = 'Writing out what we heard';
            $('typed').value = await collect().catch(() => spoken());
            sending = false;
        }
        setMode('type');
    });

    // ── Time ─────────────────────────────────────────────────────────────────

    let warned = false;
    async function tick() {
        if (!live) return;
        const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        $('time-left').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        if (left <= 120 && !warned) {
            warned = true;
            $('time').dataset.low = '';
            $('self-note').textContent = 'Two minutes left. Finish this answer and send it.';
        }
        if (left === 0 && !sending) {
            // An answer in progress still counts. The server ends the interview when it arrives.
            const unsent = mode === 'type' ? $('typed').value.trim() : listening && (recorder || spoken());
            if (unsent) await send();
            else await finish();
        }
    }

    async function finish() {
        if (sending) return;
        sending = true;
        stopListening();
        stopVoice();
        try {
            render(await call('/finish', inRoom()), false);
        } catch (error) {
            if (!handleRoomError(error)) answerError(error.message);
        } finally {
            sending = false;
        }
    }

    $('end').addEventListener('click', () => {
        cover('End the interview now?', `You're on question ${state.question} of ${state.max_questions}. Your answers so far will be sent, and you can't come back in.`, 'End interview', finish, 'Keep going');
    });

    // ── Staying in the room ──────────────────────────────────────────────────

    async function report(kind) {
        if (!live) return;
        try {
            const snapshot = await call('/events', inRoom({ kind }));
            state = { ...state, strikes: snapshot.strikes };
            if (snapshot.ended) finished(snapshot.end_reason);
        } catch (error) {
            handleRoomError(error);
        }
    }

    const lastNoted = {};
    function note(kind) {
        if (page.practice || Date.now() - (lastNoted[kind] || 0) < NOTE_COOLDOWN_MS) return;
        lastNoted[kind] = Date.now();
        report(kind);
    }

    const isAway = () => document.hidden || !document.hasFocus() || (fullscreenGranted && !document.fullscreenElement);
    let awayTimer = null;

    // Switching tabs fires several events at once. They count as one, and only if it wasn't a slip.
    function checkAway() {
        if (!live || page.practice) return;
        if (!isAway()) {
            clearTimeout(awayTimer);
            awayTimer = null;
            return;
        }
        if (awayTimer) return;
        awayTimer = setTimeout(async () => {
            if (!live || !isAway()) { awayTimer = null; return; }
            await report('left_screen');
            if (!live) return;
            const remaining = state.max_strikes - state.strikes;
            cover('Come back to the interview', `You left the interview screen. If it happens ${remaining === 1 ? 'once more' : `${remaining} more times`}, the interview ends.`, 'Return to the interview', async () => {
                await enterFullscreen();
                hideCover();
                awayTimer = null;
            });
        }, AWAY_GRACE_MS);
    }
    document.addEventListener('visibilitychange', checkAway);
    document.addEventListener('fullscreenchange', checkAway);
    window.addEventListener('blur', checkAway);
    window.addEventListener('focus', checkAway);
    window.addEventListener('beforeunload', (event) => { if (live) event.preventDefault(); });
    window.addEventListener('offline', () => live && banner('You are offline. Keep this tab open, and we will carry on when you are back.'));
    window.addEventListener('online', () => banner(''));

    // Camera checks are notes for the hiring team, never penalties: lighting and cameras vary.
    let faces = null;
    const streaks = { no_face: 0, several_faces: 0, camera_dark: 0 };
    const NOTES = {
        camera_off: 'Your camera is off. Turn it back on if you can.',
        camera_dark: 'Your picture is very dark. More light would help.',
        no_face: "We can't see you. Move back into the frame.",
        several_faces: 'There seems to be someone else in the picture.',
    };

    function loadFaces() {
        const script = document.createElement('script');
        script.src = '/static/vendor/face/face-api.js';
        script.onload = async () => {
            try {
                await window.faceapi.tf.setBackend('webgl').catch(() => window.faceapi.tf.setBackend('cpu'));
                await window.faceapi.tf.ready();
                await window.faceapi.nets.tinyFaceDetector.loadFromUri('/static/vendor/face');
                faces = window.faceapi;
            } catch (error) {
                console.warn('Face check unavailable', error);
            }
        };
        document.head.appendChild(script);
    }

    const probe = document.createElement('canvas');
    probe.width = 32;
    probe.height = 18;

    function brightness(video) {
        const context = probe.getContext('2d', { willReadFrequently: true });
        context.drawImage(video, 0, 0, probe.width, probe.height);
        const { data } = context.getImageData(0, 0, probe.width, probe.height);
        let sum = 0;
        for (let index = 0; index < data.length; index += 4) sum += 0.21 * data[index] + 0.72 * data[index + 1] + 0.07 * data[index + 2];
        return sum / (data.length / 4);
    }

    async function checkCamera() {
        if (!live || document.hidden) return;
        const video = $('self-video');
        const track = stream?.getVideoTracks()[0];
        let problem = null;
        if (!track || track.readyState !== 'live' || track.muted) {
            problem = 'camera_off';
            note(problem);
        } else if (video.readyState >= 2) {
            let found = null;
            if (brightness(video) < 18) found = 'camera_dark';
            else if (faces) {
                const seen = await faces.detectAllFaces(video, new faces.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 }));
                if (seen.length === 0) found = 'no_face';
                if (seen.filter((face) => face.score > 0.7).length > 1) found = 'several_faces';
            }
            // Three checks in a row, about 12 seconds, so looking away or leaning over isn't noted.
            for (const kind of Object.keys(streaks)) streaks[kind] = kind === found ? streaks[kind] + 1 : 0;
            if (found && streaks[found] >= 3) { problem = found; note(found); }
        }
        if (!warned) $('self-note').textContent = problem ? NOTES[problem] : '';
    }

    // ── Overlays and the end ─────────────────────────────────────────────────

    let coverAction = null;
    function cover(title, text, action, onAction, cancel) {
        $('cover-title').textContent = title;
        $('cover-text').textContent = text;
        $('cover-action').textContent = action;
        $('cover-cancel').textContent = cancel || '';
        show('cover-cancel', Boolean(cancel));
        coverAction = onAction;
        show('cover', true);
        $(cancel ? 'cover-cancel' : 'cover-action').focus();
    }
    function hideCover() { show('cover', false); }
    $('cover-action').addEventListener('click', () => { hideCover(); coverAction?.(); });
    $('cover-cancel').addEventListener('click', hideCover);

    function finished(reason) {
        if (page.practice) {
            closeDoors('Practice finished', 'Reload the practice page to go again with different questions.');
        } else if (/three times/.test(reason)) {
            closeDoors('The interview has ended', 'You left the interview screen three times. The answers you gave are saved, and the hiring team will read them. Contact them if something went wrong.');
        } else {
            closeDoors("That's everything. Thank you.", `${/Time ran out/.test(reason) ? 'Time is up. ' : ''}Your answers are saved and the room is locked. The hiring team will read them and get back to you. You can close this tab.`);
        }
    }

    function closeDoors(title, text) {
        live = false;
        clearInterval(clock);
        clearInterval(checks);
        clearTimeout(awayTimer);
        stopListening();
        stopVoice();
        stream?.getTracks().forEach((track) => track.stop());
        audioContext?.close().catch(() => undefined);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        hideCover();
        banner('');
        const heading = document.createElement('h1');
        heading.textContent = title;
        heading.tabIndex = -1;
        const body = document.createElement('p');
        body.textContent = text;
        $('plate').append(heading, body);
        show('doors', true);
        // The next frame, so the doors are seen closing.
        requestAnimationFrame(() => requestAnimationFrame(() => { $('doors').dataset.doors = 'shut'; heading.focus(); }));
    }

    setUpLobby();
    if (!page.practice) loadFaces();

    // ── Practice set-up ──────────────────────────────────────────────────────

    function setUpPractice() {
        const form = document.getElementById('practice-form');
        const error = document.getElementById('practice-error');
        const button = document.getElementById('practice-start');
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            error.hidden = true;
            button.disabled = true;
            try {
                const response = await fetch('/practice', { method: 'POST', body: new FormData(form) });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error);
                window.location.href = `/?context_id=${data.room_id}`;
            } catch (problem) {
                error.textContent = problem.message || "We couldn't set up the room. Please try again.";
                error.hidden = false;
                button.disabled = false;
            }
        });
        return undefined;
    }
})();

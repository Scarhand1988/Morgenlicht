/* Alltag-Extras: Aufsteh-Kontrolle, Termine, Abend-Check, Frost, Widget, Lampen, Schlafdaten.
   Nur in der Android-App. Alles ist ab Werk aus. Diese Datei zeigt an und fragt; gerechnet und geweckt wird in Android.
   Nutzt Helfer aus index.html (t, sheet, notify, s, parsed …), deshalb erst nach dem Laden der Seite aufrufen. */
const extrasBridge = () => parent.MorgenlichtExtras;
const hueText = {
  button: () => t('Drücke zuerst den runden Knopf auf der Bridge und tippe dann innerhalb von 30 Sekunden auf „Verbinden“.', 'First press the round button on the bridge, then tap “Connect” within 30 seconds.'),
  address: () => t('Das ist keine Adresse aus deinem WLAN, zum Beispiel 192.168.178.30.', 'This is not an address from your Wi-Fi, for example 192.168.178.30.'),
  offline: () => t('Keine Bridge erreichbar. Ist das Handy im selben WLAN?', 'No bridge reachable. Is the phone on the same Wi-Fi?'),
  refused: () => t('Die Bridge hat die Verbindung abgelehnt.', 'The bridge refused the connection.'),
  save: () => t('Speichern fehlgeschlagen', 'Save failed'),
};
const extrasDuration = (ms) => {
  const m = Math.max(0, Math.round(ms / 60000));
  return (m >= 60 ? Math.floor(m / 60) + t(' Std. ', ' h ') : '') + (m % 60) + ' min';
};
/** Vorschlag für den nächsten Morgen in einem Satz; '' ohne Vorschlag */
function outlookText(x) {
  const parts = [];
  if (x.event) parts.push(fmt(new Date(x.event.begin)) + ' ' + (x.event.title || t('(ohne Titel)', '(no title)')));
  if (x.frost) parts.push(t('Frost möglich: ', 'Frost possible: ') + Math.round(x.temperature) + ' °C');
  return parts.join(' · ');
}
let outlookCache = {}, outlookAt = 0;
/** Startseite: nur sichtbar, wenn es wirklich einen Vorschlag gibt. Der Kalender wird höchstens einmal je Minute gelesen. */
function renderOutlook() {
  const line = $('extrasLine'), bridge = extrasBridge();
  if (!line || !bridge) return;
  if (Date.now() - outlookAt > 60000) {
    outlookAt = Date.now();
    outlookCache = parsed(() => bridge.outlook());
  }
  line.hidden = !outlookCache.suggest || s.onceDate === outlookCache.date;
  if (!line.hidden) line.textContent = outlookText(outlookCache) + ' · ' + t('Wecken um ', 'Wake at ') + outlookCache.suggest + '?';
}
/** Den Vorschlag als einmalige Weckzeit stellen. Erst wenn Android sie bestätigt, gilt sie als gestellt. */
function applyOutlook(shown) {
  const now = parsed(() => extrasBridge().outlook());
  outlookAt = 0;
  if (!now.suggest || now.suggest !== shown.suggest || now.date !== shown.date) {
    extrasPanel();
    notify(t('Daten geändert. Bitte neu prüfen.', 'Data changed. Please review again.'));
    return;
  }
  if (!days.some(Boolean)) {
    notify(t('Schalte zuerst einen Wochentag ein.', 'Turn on a weekday first.'));
    return;
  }
  panelEl.close();
  dropFutureAuto();
  if (s.skip === now.date) s.skip = '';
  s.onceDate = now.date;
  s.onceTime = now.suggest;
  render();
  if (host.state().end) flush(); else live();
  render();
  const result = host.state();
  notify(result.end === +new Date(now.date + 'T' + now.suggest + ':00') && result.confirmed
    ? t('Wecker einmalig auf ', 'Alarm set once to ') + now.suggest + t(' gestellt.', '.')
    : t('Weckzeit nicht bestätigt. Bitte Systemwecker prüfen!', 'Alarm time not confirmed. Check system alarm!'));
}
function extrasPanel() {
  const bridge = extrasBridge();
  if (!bridge) return;
  const again = panelEl.open && !!$('xAwake'), scroll = again ? panelEl.scrollTop : 0,
    unfolded = again ? [...panelEl.querySelectorAll('details[open]')].map((d) => d.id) : [];
  const x = parsed(() => bridge.config()), hue = x.hue, off = t('aus', 'off');
  const options = (list) => list.map(([v, n]) => '<option value="' + v + '">' + n + '</option>').join('');
  const row = (label, input) => '<label class="row">' + label + input + '</label>';
  const box = (id) => '<input type="checkbox" id="' + id + '">';
  const button = (id, label) => '<button class="choice" id="' + id + '">' + label + '</button>';
  sheet(t('Alltag-Extras', 'Everyday extras'),
    '<p>' + t('Alles ist freiwillig und einzeln schaltbar. Fällt ein Extra aus, klingelt der Wecker trotzdem.', 'Everything is optional and can be switched separately. If an extra fails, the alarm still rings.') + '</p>' +
    '<div id="xOutlook" hidden><h3>' + t('Nächster Morgen', 'Next morning') + '</h3><p id="xOutlookText"></p>' + button('xApply', '') + '</div>' +

    '<h3>' + t('Bist du wirklich wach?', 'Are you really awake?') + '</h3><p>' + t('Nach dem Aufstehen fragt die App noch einmal nach. Ohne Antwort klingelt es nach 2 Minuten wieder, höchstens dreimal.', 'After getting up the app asks again. Without an answer it rings again after 2 minutes, at most three times.') + '</p>' +
    row(t('Nachfragen nach', 'Ask after'), '<select id="xAwake">' + options([[0, off], ...[3, 5, 10, 15].map((m) => [m, m + ' min'])]) + '</select>') +

    '<h3>' + t('Termine', 'Events') + '</h3><p>' + t('Liest nur. Google Kalender und FamilyWall erscheinen hier, wenn sie mit dem Android-Kalender synchronisiert sind.', 'Read-only. Google Calendar and FamilyWall appear here when they sync with the Android calendar.') + '</p>' +
    row(t('Ersten Termin beachten und früher wecken vorschlagen', 'Check the first event and suggest waking earlier'), box('xFirst')) +
    row(t('Zeit vom Wecken bis zum Termin', 'Time from waking to the event'), '<select id="xPrep">' + options([30, 45, 60, 75, 90, 105, 120, 150, 180, 240].map((m) => [m, extrasDuration(m * 60000)])) + '</select>') +
    row(t('Nächsten Termin auf dem Weckbildschirm zeigen (auch bei gesperrtem Handy)', 'Show the next event on the alarm screen (even when locked)'), box('xMorning')) +
    button('xCalendarPermission', t('Kalenderzugriff freigeben', 'Grant calendar access')) +
    '<details id="xCalendars"><summary>' + t('Kalender auswählen', 'Choose calendars') + '</summary><p>' + t('Ohne Auswahl zählen alle sichtbaren Kalender.', 'Without a selection all visible calendars count.') + '</p><div id="xCalendarList"></div></details>' +

    '<h3>' + t('Abend-Check', 'Evening check') + '</h3><p>' + t('Ein Hinweis am Abend: Weckzeit, Zeit bis dahin, erster Termin und ob das Handy lädt.', 'One notification in the evening: alarm time, time left, first event and whether the phone is charging.') + '</p>' +
    row(t('Abends erinnern', 'Remind in the evening'), box('xEvening')) +
    row(t('Uhrzeit', 'Time'), '<input type="time" id="xEveningTime">') +
    row(t('Bei Frost früher wecken vorschlagen', 'Suggest waking earlier on frost'), '<select id="xFrost">' + options([[0, off], ...[10, 15, 20, 30].map((m) => [m, m + ' min'])]) + '</select>') +
    '<div id="xFrostBox"><p>' + t('Der Abend-Check fragt dafür Open-Meteo nach dem Wetter. Übertragen wird nur der Ort, den du hier wählst, nicht dein Standort.', 'For this the evening check asks Open-Meteo for the weather. Only the place you choose here is sent, not your location.') +
    ' <a href="https://open-meteo.com/">Open-Meteo</a> · CC BY 4.0</p><p id="xPlaceNow"></p>' +
    row(t('Ort', 'Place'), '<input id="xPlace" maxlength="60">') + button('xPlaceFind', t('Ort suchen', 'Find place')) + '<div id="xPlaces"></div></div>' +

    '<h3>' + t('Widget', 'Widget') + '</h3><p>' + t('Nächster Wecker auf dem Startbildschirm, mit „Überspringen“. Zum Schutz vor Versehen musst du zweimal tippen.', 'Next alarm on the home screen, with “Skip”. You need to tap twice to prevent accidents.') + '</p>' +
    button('xWidget', t('Widget hinzufügen', 'Add widget')) +

    '<h3>Philips Hue</h3><p>' + t('Deine Lampen machen den Sonnenaufgang mit. Die App spricht direkt im WLAN mit der Hue Bridge, ohne Hue-Konto.', 'Your lamps join the sunrise. The app talks directly to the Hue Bridge on your Wi-Fi, without a Hue account.') + '</p>' +
    (hue
      ? '<p id="xHueNow"></p><div id="xHueRoom"' + (hue.room ? '' : ' hidden') + '>' + row(t('Lampen beim Wecken nutzen', 'Use lamps for waking'), box('xHueOn')) +
        row(t('Hellste Stufe', 'Maximum brightness'), '<select id="xHueLevel">' + options([20, 40, 60, 80, 100].map((v) => [v, v + ' %'])) + '</select>') +
        row(t('Nach dem Aufstehen ausschalten', 'Turn off after getting up'), box('xHueAfter')) + button('xHueTest', t('10 Sekunden testen', 'Test for 10 seconds')) + '</div>' +
        button('xHueRooms', t('Raum wählen', 'Choose room')) + '<div id="xHueList"></div>' + button('xHueForget', t('Bridge trennen', 'Disconnect bridge'))
      : button('xHueSearch', t('Bridge suchen', 'Find bridge')) + '<div id="xHueList"></div>' +
        row(t('Adresse der Bridge', 'Bridge address'), '<input id="xHueIp" inputmode="decimal" maxlength="15" placeholder="192.168.178.30">') +
        '<p id="xHueState" role="status">' + hueText.button() + '</p>' + button('xHuePair', t('Verbinden', 'Connect'))) +

    '<h3>' + t('Schlafdaten', 'Sleep data') + '</h3><p>' + (x.sleepSupported
      ? t('Zeigt die Schlafdauer, die eine Uhr oder Schlaf-App in Health Connect gespeichert hat. Die App speichert davon nichts und ändert deshalb keine Weckzeit.', 'Shows the sleep duration a watch or sleep app stored in Health Connect. The app stores none of it and changes no alarm because of it.')
      : t('Health Connect braucht Android 14 oder neuer.', 'Health Connect requires Android 14 or later.')) + '</p><p id="xSleep" role="status"></p>' +
    button('xSleepPermission', t('Schlafdaten freigeben', 'Grant sleep data')),
    'panelEl.close()');
  for (const id of unfolded) if ($(id)) $(id).open = true;
  panelEl.scrollTop = scroll;

  const save = (change, redraw = true) => {
    const ok = bridge.save(JSON.stringify(change));
    outlookAt = 0;
    if (redraw || !ok) extrasPanel();
    if (!ok) notify(t('Speichern fehlgeschlagen', 'Save failed'));
    return ok;
  };
  const needCalendar = () => { if (!x.calendarPermission) bridge.requestCalendar(); };

  const next = parsed(() => bridge.outlook()), text = outlookText(next);
  $('xOutlook').hidden = !text && !next.suggest;
  $('xOutlookText').textContent = text + (next.alarm ? ' · ' + t('Wecker um ', 'Alarm at ') + next.alarm : '') +
    (next.tooEarly ? ' · ' + t('Ein passender Vorschlag läge zu früh. Bitte selbst stellen.', 'A matching suggestion would be too early. Please set it yourself.') : '');
  $('xApply').hidden = !next.suggest;
  $('xApply').textContent = t('Einmalig um ', 'Wake once at ') + next.suggest + t(' wecken', '');
  $('xApply').onclick = () => applyOutlook(next);

  $('xAwake').value = x.awake || 0;
  $('xAwake').onchange = (e) => save({awake: +e.target.value});
  $('xFirst').checked = !!x.first;
  $('xFirst').onchange = (e) => { if (save({first: e.target.checked}) && e.target.checked) needCalendar(); };
  $('xMorning').checked = !!x.morning;
  $('xMorning').onchange = (e) => { if (save({morning: e.target.checked}) && e.target.checked) needCalendar(); };
  $('xPrep').value = x.prep;
  $('xPrep').onchange = (e) => save({prep: +e.target.value});
  $('xCalendarPermission').hidden = !!x.calendarPermission;
  $('xCalendarPermission').onclick = needCalendar;
  $('xCalendars').hidden = !x.calendarPermission;
  const calendars = x.calendarPermission ? parsed(() => intelligenceBridge().calendars()) : [];
  for (const c of Array.isArray(calendars) ? calendars : []) {
    const label = document.createElement('label'), input = document.createElement('input');
    label.className = 'row';
    label.textContent = [c.name, c.account].filter(Boolean).join(' · ');
    input.type = 'checkbox';
    input.value = c.id;
    input.checked = x.calendars.includes(String(c.id));
    input.onchange = () => save({calendars: [...$('xCalendarList').querySelectorAll('input:checked')].map((b) => b.value)});
    label.append(input);
    $('xCalendarList').append(label);
  }

  $('xEvening').checked = !!x.evening;
  $('xEveningTime').value = x.evening || '21:00';
  $('xEvening').onchange = (e) => save({evening: e.target.checked ? $('xEveningTime').value || '21:00' : ''});
  $('xEveningTime').onchange = (e) => { if (x.evening && e.target.value) save({evening: e.target.value}); };
  $('xFrost').value = x.frost || 0;
  $('xFrost').onchange = (e) => save(+e.target.value && !x.evening ? {evening: $('xEveningTime').value || '21:00', frost: +e.target.value} : {frost: +e.target.value});
  $('xFrostBox').hidden = !x.frost;
  $('xPlaceNow').textContent = x.place ? t('Gewählt: ', 'Chosen: ') + x.place : t('Noch kein Ort gewählt.', 'No place chosen yet.');
  $('xPlaceFind').onclick = () => {
    $('xPlaces').textContent = t('Suche …', 'Searching …');
    bridge.findPlace($('xPlace').value);
  };
  $('xWidget').onclick = () => {
    if (!bridge.addWidget()) notify(t('Bitte über den Startbildschirm hinzufügen: lange drücken, dann „Widgets“.', 'Please add it from the home screen: long press, then “Widgets”.'));
  };

  if (hue) {
    $('xHueNow').textContent = t('Verbunden mit ', 'Connected to ') + hue.ip + (hue.room ? ' · ' + hue.room : '');
    $('xHueOn').checked = !!hue.on;
    $('xHueOn').onchange = (e) => save({lampsOn: e.target.checked});
    $('xHueLevel').value = hue.level;
    $('xHueLevel').onchange = (e) => save({lampsLevel: +e.target.value});
    $('xHueAfter').checked = !!hue.after;
    $('xHueAfter').onchange = (e) => save({lampsAfter: e.target.checked});
    $('xHueTest').onclick = () => bridge.hueTest();
    $('xHueRooms').onclick = () => { $('xHueList').textContent = t('Suche …', 'Searching …'); bridge.hueRooms(); };
    $('xHueForget').onclick = () => { if (!bridge.hueForget()) notify(t('Speichern fehlgeschlagen', 'Save failed')); extrasPanel(); };
  } else {
    $('xHueSearch').onclick = () => { $('xHueList').textContent = t('Suche …', 'Searching …'); bridge.hueSearch(); };
    $('xHuePair').onclick = () => { $('xHueState').textContent = t('Verbinde …', 'Connecting …'); bridge.huePair($('xHueIp').value); };
  }

  $('xSleepPermission').hidden = !x.sleepSupported || x.sleepPermission;
  $('xSleepPermission').onclick = () => bridge.sleepPermission();
  if (x.sleepPermission) bridge.sleepRead();
}
/** Antworten aus Android (Netz, Lampen, Schlafdaten). Ist das Blatt inzwischen zu, passiert nichts. */
function extrasAnswer(name, data) {
  if (!panelEl.open || !$('xAwake')) return;
  const choices = (id, list, empty, label, pick) => {
    const out = $(id);
    if (!out) return;
    out.textContent = list && list.length ? '' : empty;
    for (const item of list || []) {
      const b = document.createElement('button');
      b.className = 'choice';
      b.textContent = label(item);
      b.onclick = () => pick(item);
      out.append(b);
    }
  };
  if (name === 'permission' || name === 'weather') extrasPanel();
  else if (name === 'places') choices('xPlaces', data, data ? t('Kein Ort gefunden.', 'No place found.') : t('Keine Verbindung.', 'No connection.'),
    (p) => [p.name, p.region].filter(Boolean).join(' · '), (p) => { extrasBridge().setPlace(p.name, p.lat, p.lon); outlookAt = 0; extrasPanel(); });
  else if (name === 'bridges') choices('xHueList', data, t('Keine Bridge gefunden. Du kannst die Adresse unten eintippen.', 'No bridge found. You can type the address below.'),
    (ip) => ip, (ip) => { $('xHueIp').value = ip; $('xHueState').textContent = hueText.button(); });
  else if (name === 'rooms') choices('xHueList', data, data ? t('Die Bridge meldet keine Räume mit Lampen.', 'The bridge reports no rooms with lamps.') : hueText.offline(),
    (r) => r.name, (r) => { if (!extrasBridge().hueChoose(r.id, r.name)) notify(t('Speichern fehlgeschlagen', 'Save failed')); extrasPanel(); });
  else if (name === 'paired') {
    if (data === '') { extrasPanel(); extrasBridge().hueRooms(); }
    else if ($('xHueState')) $('xHueState').textContent = (hueText[data] || hueText.offline)();
  } else if (name === 'tested') notify(data ? t('Die Lampen werden jetzt heller.', 'The lamps are getting brighter.') : t('Lampen nicht erreichbar.', 'Lamps not reachable.'));
  else if (name === 'sleep') $('xSleep').textContent = !data || data.problem ? t('Schlafdaten nicht lesbar.', 'Sleep data not readable.')
    : !data.nights ? t('Keine Schlafdaten in den letzten 7 Tagen.', 'No sleep data in the last 7 days.')
    : (data.last ? t('Letzte Nacht: ', 'Last night: ') + extrasDuration(data.last * 60000) + ' · ' : '') +
      t('Schnitt aus ', 'Average of ') + data.nights + t(data.nights === 1 ? ' Nacht: ' : ' Nächten: ', data.nights === 1 ? ' night: ' : ' nights: ') + extrasDuration(data.average * 60000);
}

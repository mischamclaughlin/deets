using Toybox.Application;
using Toybox.Application.Storage;
using Toybox.Background;
using Toybox.Communications;
using Toybox.System;
using Toybox.Time;
using Toybox.WatchUi;
import Toybox.Lang;

// Only small typed messages cross between the service and the watch face.
// Storage records include the installer credential so a replacement pairing
// never acknowledges a revision belonging to the previous pairing.
(:background)
module WirelessStorage {
    const STAGED = "deets.staged.v1";
    const ACTIVE = "deets.active.v1";
    const REJECTED = "deets.rejected.v1";

    function stored(key as String) as Array or Null {
        var record = Storage.getValue(key);
        return record instanceof Array && record.size() >= 2 && record[0] instanceof String &&
               record[1] instanceof Number && record[1] > 0 ? record : null;
    }

    function read(key as String) as Array or Null {
        var record = stored(key);
        return record != null && record[0].equals(WirelessConfig.TOKEN) ? record : null;
    }

    function revision(key as String) as Number {
        var record = read(key);
        return record == null ? 0 : record[1];
    }
}

(:background)
class WirelessApp extends Application.AppBase {
    (:foreground)
    private var _view as DesignerView or Null;

    function initialize() { AppBase.initialize(); }

    (:foreground)
    function onStart(state as Dictionary or Null) as Void {
        if (Background.getTemporalEventRegisteredTime() == null) {
            Background.registerForTemporalEvent(new Time.Duration(300));
        }
    }

    (:foreground)
    function getInitialView() {
        var view = new DesignerView();
        _view = view;
        return [view];
    }

    (:foreground)
    function onBackgroundData(data as Application.PropertyValueType) as Void {
        var view = _view;
        if (data instanceof Number && view != null) { view.fetchStaged(); }
    }

    (:background)
    function getServiceDelegate() { return [new WirelessService()]; }
}

(:background)
class WirelessService extends System.ServiceDelegate {
    private var _started = 0;
    private var _applied = 0;
    private var _rejected = 0;
    private var _revision = 0;
    private var _count = 0;
    private var _chunks = [] as Array<String>;

    function initialize() { ServiceDelegate.initialize(); }

    function onTemporalEvent() as Void {
        _started = System.getTimer();
        _applied = WirelessStorage.revision(WirelessStorage.ACTIVE);
        _rejected = WirelessStorage.revision(WirelessStorage.REJECTED);
        var stage = WirelessStorage.read(WirelessStorage.STAGED);
        if (stage != null && stage.size() == 4 && stage[1] > _applied && stage[1] > _rejected &&
            stage[2] instanceof Number && stage[2] > 0 && stage[2] <= WirelessConfig.MAX_CHUNKS &&
            stage[3] instanceof Array && stage[3].size() <= stage[2]) {
            _revision = stage[1];
            _count = stage[2];
            _chunks = stage[3] as Array<String>;
        }
        request();
    }

    private function request() as Void {
        var complete = _count != 0 && _chunks.size() == _count;
        try {
            Communications.makeWebRequest(WirelessConfig.URL,
                { "applied" => _applied, "rejected" => _rejected,
                  "revision" => complete ? 0 : _revision, "index" => complete ? 0 : _chunks.size() },
                { :method => Communications.HTTP_REQUEST_METHOD_GET,
                  :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON,
                  :headers => { "Authorization" => "Bearer " + WirelessConfig.TOKEN } },
                method(:onResponse));
        } catch (exception) {
            Background.exit(complete ? _revision : null);
        }
    }

    function onResponse(code as Number, value as Dictionary or String or Null) as Void {
        var complete = _count != 0 && _chunks.size() == _count;
        if (code != 200 || !(value instanceof Dictionary)) {
            Background.exit(complete ? _revision : null);
            return;
        }
        var revision = value["revision"];
        var count = value["count"];
        var index = value["index"];
        var chunk = value["chunk"];
        if (!(revision instanceof Number) || !(count instanceof Number) || !(index instanceof Number) ||
            !(chunk instanceof String) || revision <= _applied || revision <= _rejected ||
            count < 1 || count > WirelessConfig.MAX_CHUNKS || index < 0 || index >= count ||
            chunk.length() < 4 || chunk.length() > WirelessConfig.CHUNK_LENGTH || (chunk.length() % 4) != 0 ||
            (index + 1 < count && chunk.length() != WirelessConfig.CHUNK_LENGTH)) {
            Background.exit(null);
            return;
        }
        if (revision < _revision || (revision == _revision && count != _count)) {
            Background.exit(null);
            return;
        }
        if (revision > _revision) {
            if (index != 0) { Background.exit(null); return; }
            _revision = revision;
            _count = count;
            _chunks = [] as Array<String>;
        } else if (complete) {
            Background.exit(revision);
            return;
        }
        if (index != _chunks.size()) { Background.exit(null); return; }
        _chunks.add(chunk);
        try {
            Storage.setValue(WirelessStorage.STAGED, [WirelessConfig.TOKEN, _revision, _count, _chunks]);
        } catch (exception) {
            Background.exit(null);
            return;
        }
        if (_chunks.size() == _count) {
            Background.exit(_revision);
        } else if (System.getTimer() - _started < 21000) {
            request();
        } else {
            Background.exit(null);
        }
    }
}

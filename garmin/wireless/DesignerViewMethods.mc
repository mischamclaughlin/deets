
    private var _activeRevision = 0;
    private var _checkStage = true;

    function fetchStaged() as Void {
        _checkStage = true;
        if (_visible) { WatchUi.requestUpdate(); }
    }

    private function restoreWireless() as Void {
        var active = WirelessStorage.stored(WirelessStorage.ACTIVE);
        if (active != null && active.size() == 4 && active[3] instanceof Array &&
            active[2] == active[3].size()) {
            try {
                configureWireless(new WirelessDesign(active[3]));
                _activeRevision = active[0].equals(WirelessConfig.TOKEN) ? active[1] : 0;
            } catch (exception) {
                configureWireless(null);
                _activeRevision = 0;
            }
        }
    }

    private function configureWireless(design as WirelessDesign or Null) as Void {
        _wireless = design;
        _elements = design == null ? [] : design.elements;
        _fonts = design == null ? [] : design.fonts;
        _fontInkBounds = design == null ? [] : design.inkBounds;
        _backgroundColour = design == null ? 0 : design.background;
        _glyphCache = {};
        _dataMinute = null;
        _provider.stop();
        _provider.designerConfigure(design == null ? [] : design.types,
                                    design == null ? [] : design.widgetTypes);
        if (_visible) { _provider.start(); }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        if (_checkStage) {
            _checkStage = false;
            var stage = WirelessStorage.read(WirelessStorage.STAGED);
            if (stage != null && stage.size() == 4 && stage[3] instanceof Array &&
                stage[2] == stage[3].size() && stage[1] > _activeRevision &&
                stage[1] > WirelessStorage.revision(WirelessStorage.REJECTED)) {
                var previous = _wireless;
                try {
                    configureWireless(new WirelessDesign(stage[3]));
                    drawWirelessFace(dc);
                    Application.Storage.setValue(WirelessStorage.ACTIVE, stage);
                    _activeRevision = stage[1];
                    return;
                } catch (exception) {
                    dc.clearClip();
                    configureWireless(previous);
                    try {
                        Application.Storage.setValue(WirelessStorage.REJECTED,
                            [WirelessConfig.TOKEN, stage[1]]);
                    } catch (storageError) {
                        // Keep using the previous design if local storage is full.
                    }
                }
            }
        }
        try {
            drawWirelessFace(dc);
        } catch (exception) {
            // Device graphics memory can be reclaimed. Rebuild the active atlas
            // from the persistent design before the next full frame.
            dc.clearClip();
            restoreWireless();
        }
    }

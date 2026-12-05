import { createRoot } from "react-dom/client";
import ExternalMap from "@florasync/leaflet-geokit/react";
import BundledMap from "@florasync/leaflet-geokit/react-bundled";

const root = createRoot(document.createElement("main"));
root.render(<ExternalMap onReady={(map) => map.clearLayers()} />);
root.render(<BundledMap onChangeText={(text) => JSON.parse(text)} />);
// @ts-expect-error The callback must accept serialized text, not a number.
root.render(<BundledMap onChangeText={(value: number) => value.toFixed()} />);
root.unmount();

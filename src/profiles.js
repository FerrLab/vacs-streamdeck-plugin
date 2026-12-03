// The bundled "vacs" profiles: one layout per Stream Deck model.
//
// Single source of truth, used by
//   - the plugin, to open the right profile for the device a key was pressed on,
//   - scripts/make-profiles.mjs, which builds the .streamDeckProfile files and the manifest entries,
//   - scripts/make-docs.mjs, which draws docs/profiles.md from the same table.
//
// Layout idea (same on every model): the top row holds the tools you reach for most, the less
// used ones go below, and whatever is left becomes Station keys. Models with dials get the
// station wheel and the volumes there.

// ---------------------------------------------------------------- key actions: [action, settings]

// Holds Left Ctrl, the usual radio PTT. Change the key in the action's settings (F13 by default).
const PTT = ["ptt", { key: "ControlLeft", mode: "hold", label: "PTT" }];
const ANSWER = ["callcontrol", {}];
const SAY_AGAIN = ["sayagain", {}];
const PRIO = ["prio", { kind: "call" }];
const RADIO_PRIO = ["prio", { kind: "radio" }];
const SOURCE = ["source", {}];
const RADIO = ["radio", {}];
const CONNECTION = ["connection", {}];
const BACK = ["back", {}];
// A direct-access key without a station yet: it shows "SET STATION" until one is picked.
const STATION = ["station", {}];

const stations = n => Array(n).fill(STATION);

// ---------------------------------------------------------------- dial actions

const STATION_WHEEL = ["stationdial", { scope: "online", include: "", showOwn: false, follow: true }];
const CALL_STATUS = ["calldial", {}];
const volume = (volumeType, step) => ["volumedial", { volumeType, step }];

// ---------------------------------------------------------------- devices

/**
 * @typedef {object} DeviceProfile
 * @property {string} id          short name used in file names and docs
 * @property {string} name        product name
 * @property {number} deviceType  Stream Deck SDK DeviceType
 * @property {string} model       device model the Stream Deck app writes into exported profiles
 * @property {number} rev         layout revision. Stream Deck installs a bundled profile once and
 *                                never updates it, so bump this whenever the layout changes.
 * @property {number} columns
 * @property {number} rows
 * @property {Array<Array<[string, object] | null>>} keys  rows of keys, top to bottom; null = empty
 * @property {Array<[string, object] | null>} [dials]      left to right
 */

/** @type {DeviceProfile[]} */
export const DEVICES = [
    {
        id: "plus",
        name: "Stream Deck +",
        deviceType: 7,
        model: "20GBD9901",
        rev: 2,
        columns: 4,
        rows: 2,
        keys: [
            [PTT, ANSWER, SAY_AGAIN, PRIO],
            [RADIO_PRIO, SOURCE, BACK, CONNECTION],
        ],
        dials: [STATION_WHEEL, volume("output", "2"), volume("input", "2"), volume("chime", "5")],
    },
    {
        id: "plus-xl",
        name: "Stream Deck + XL",
        deviceType: 13,
        model: "20GBX9901",
        rev: 1,
        columns: 9,
        rows: 4,
        keys: [
            [PTT, ANSWER, SAY_AGAIN, PRIO, RADIO_PRIO, SOURCE, RADIO, CONNECTION, BACK],
            stations(9),
            stations(9),
            stations(9),
        ],
        dials: [STATION_WHEEL, CALL_STATUS, volume("output", "2"), volume("input", "2"), volume("chime", "5"), volume("click", "5")],
    },
    {
        id: "xl",
        name: "Stream Deck XL",
        deviceType: 2,
        model: "20GAT9902",
        rev: 1,
        columns: 8,
        rows: 4,
        keys: [
            [PTT, ANSWER, SAY_AGAIN, PRIO, RADIO_PRIO, SOURCE, RADIO, CONNECTION],
            stations(8),
            stations(8),
            [...stations(7), BACK],
        ],
    },
    {
        id: "classic",
        name: "Stream Deck",
        deviceType: 0,
        model: "20GAA9902",
        rev: 1,
        columns: 5,
        rows: 3,
        keys: [
            [PTT, ANSWER, SAY_AGAIN, PRIO, RADIO_PRIO],
            stations(5),
            [STATION, SOURCE, RADIO, CONNECTION, BACK],
        ],
    },
    {
        id: "neo",
        name: "Stream Deck Neo",
        deviceType: 9,
        model: "20GBJ9901",
        rev: 1,
        columns: 4,
        rows: 2,
        keys: [
            [PTT, ANSWER, SAY_AGAIN, PRIO],
            [...stations(3), BACK],
        ],
    },
    {
        id: "mini",
        name: "Stream Deck Mini",
        deviceType: 1,
        model: "20GAI9901",
        rev: 1,
        columns: 3,
        rows: 2,
        keys: [
            [PTT, ANSWER, SAY_AGAIN],
            [...stations(2), BACK],
        ],
    },
    {
        id: "pedal",
        name: "Stream Deck Pedal",
        deviceType: 5,
        model: "20GBF9901",
        rev: 1,
        columns: 3,
        rows: 1,
        // PTT under the wide middle pedal
        keys: [[ANSWER, PTT, SAY_AGAIN]],
    },
];

const FILE_LABEL = { plus: "Plus", "plus-xl": "Plus XL", xl: "XL", classic: "Classic", neo: "Neo", mini: "Mini", pedal: "Pedal" };

/** Path of a bundled profile, as listed in the manifest: relative to the plugin folder, no extension. */
export const profilePath = device => `profiles/vacs ${FILE_LABEL[device.id]} ${device.rev}`;

/** The bundled profile for a Stream Deck SDK device type, or undefined when there is none. */
export function profileForDeviceType(deviceType) {
    const device = DEVICES.find(d => d.deviceType === deviceType);
    return device && profilePath(device);
}

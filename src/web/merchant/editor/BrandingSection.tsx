import { useEffect, useId, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { FONTS, type CheckoutConfig } from "../../../shared/config";
import { pageColor, readableOn, themeVars } from "../../checkout/theme";
import { useGoogleFont } from "../../checkout/useGoogleFont";
import { contrastNote, couldBecomeHex, readHex } from "../color";
import { LOGO_ACCEPT, logoVisibilityNote, readLogoFile, sampleLogo } from "../logo";
import { Field, Segmented, type Option } from "./controls";

type Branding = CheckoutConfig["branding"];

const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** One line for the section's header: "Inter, rounded, light, split". */
export const describeBranding = (b: Branding): string => `${b.font}, ${b.corners}, ${b.theme}, ${b.layout}`;

/* ---------- Logo ---------- */

const UploadIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M10 13V4.5M6.75 7.5L10 4.25l3.25 3.25M4 12.5v1.75A1.75 1.75 0 005.75 16h8.5A1.75 1.75 0 0016 14.25V12.5" {...stroke} />
  </svg>
);

type Branded = { branding: Branding };
/** What the branding controls need of an editor. The checkout's editor and the portal's both fit. */
export type BrandingEditor = {
  config: Branded | null; validConfig: Branded | null;
  update: (mutator: (draft: Branded) => void) => void;
  errorFor: (path: string) => string | undefined;
};

const hasFiles = (e: { dataTransfer: DataTransfer | null }) => Boolean(e.dataTransfer?.types.includes("Files"));

function LogoField({ editor }: { editor: BrandingEditor }) {
  const { logo } = editor.config!.branding;
  const shown = editor.validConfig!.branding;
  const [refusal, setRefusal] = useState<string>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const ids = useId();
  const error = refusal ?? editor.errorFor("branding.logo");

  // The logo's pixels, read by drawing it small. They say whether it will show against what is behind it.
  const [pixels, setPixels] = useState<Uint8ClampedArray | null>(null);
  useEffect(() => {
    let current = true;
    setPixels(null);
    if (logo) void sampleLogo(logo).then((data) => { if (current) setPixels(data); });
    return () => { current = false; };
  }, [logo]);
  const faint = logo ? logoVisibilityNote(pixels, shown) : null;

  // A file dropped beside the drop zone would otherwise replace the builder with the file itself.
  useEffect(() => {
    const ignore = (e: globalThis.DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    document.addEventListener("dragover", ignore);
    document.addEventListener("drop", ignore);
    return () => {
      document.removeEventListener("dragover", ignore);
      document.removeEventListener("drop", ignore);
    };
  }, []);

  async function take(file: File | undefined) {
    if (!file) return;
    // Read here, in the browser. The image goes nowhere but into this checkout's own configuration.
    const result = await readLogoFile(file);
    if (result.ok) {
      setRefusal(undefined);
      editor.update((draft) => { draft.branding.logo = result.dataUrl; });
    } else {
      setRefusal(result.message);
    }
  }
  function onDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setOver(false);
    void take(e.dataTransfer.files[0]);
  }
  function remove() {
    setRefusal(undefined);
    editor.update((draft) => { draft.branding.logo = null; });
    choose.current?.focus();
  }

  return (
    <div className="ed-group" role="group" aria-labelledby={`${ids}-label`}>
      <span className="ed-label" id={`${ids}-label`}>Logo</span>
      <div
        className="ed-logo" data-over={over ? "" : undefined} data-set={logo ? "" : undefined} data-invalid={error ? "" : undefined}
        onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
        onDrop={onDrop}
      >
        {logo ? (
          // On the color it will sit on in the checkout: the brand panel of the split layout, or the page.
          <span className="ed-logo-thumb" style={{ background: shown.layout === "split" ? shown.color : pageColor(shown.theme) }}>
            <img src={logo} alt="Your logo" />
          </span>
        ) : (
          <span className="ed-logo-icon"><UploadIcon /></span>
        )}
        <div className="ed-logo-text">
          {logo ? null : <p className="ed-logo-title">Drop an image here</p>}
          <p className={logo ? "visually-hidden" : "ed-hint"} id={`${ids}-types`}>PNG, JPG, WebP, GIF or SVG, up to 400 KB</p>
        </div>
        <div className="ed-logo-actions">
          {/* Remove comes first, so the button that takes the place of "Choose a file", under the pointer, is Replace. */}
          {logo ? <button type="button" className="button button-small" onClick={remove}>Remove</button> : null}
          <button
            type="button" className="button button-small ed-logo-choose" ref={choose}
            aria-describedby={error ? `${ids}-types ${ids}-error` : `${ids}-types`}
            onClick={() => input.current?.click()}
          >
            {logo ? "Replace" : "Choose a file"}
          </button>
        </div>
        <input
          type="file" hidden tabIndex={-1} ref={input} accept={LOGO_ACCEPT} aria-label="Logo file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared, so choosing the same file again after a refusal is still a change.
            e.target.value = "";
            void take(file);
          }}
        />
      </div>
      {error ? <p className="ed-error" role="alert" id={`${ids}-error`}>{error}</p>
        : faint ? <p className="ed-hint" role="status">{faint}. A version with more contrast will stand out.</p> : null}
    </div>
  );
}

/* ---------- Brand color ---------- */

const SWATCHES: { name: string; value: string }[] = [
  { name: "Blue", value: "#0B5FFF" },
  { name: "Indigo", value: "#5B4BDB" },
  { name: "Plum", value: "#9C36B5" },
  { name: "Rose", value: "#D6336C" },
  { name: "Orange", value: "#E8590C" },
  { name: "Forest", value: "#1F7A4D" },
  { name: "Teal", value: "#0E7C86" },
  { name: "Ink", value: "#16191D" },
];

const CheckIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.25 7.5l2.5 2.5 5-5.5" {...stroke} strokeWidth={1.75} /></svg>
);

/**
 * Swatches, the system's color picker and a box for a hex code, all showing the same color. Only a whole
 * color reaches the checkout: a code that is half typed waits, and one that can never be a color is marked.
 */
function ColorField({ editor }: { editor: BrandingEditor }) {
  const draftColor = editor.config!.branding.color;
  // The last color that was valid. The swatches and the picker show it while the box holds something else.
  const shown = editor.validConfig!.branding;
  const [text, setText] = useState(draftColor);
  const name = useId();

  const save = (color: string) => { if (color !== draftColor) editor.update((draft) => { draft.branding.color = color; }); };
  function choose(color: string) {
    setText(color);
    save(color);
  }
  function type(typed: string) {
    setText(typed);
    const whole = /^#?[0-9a-f]{6}$/i.test(typed.trim()) ? readHex(typed) : null;
    if (whole) save(whole);
    // On its way to a color: nothing to report yet, and an earlier complaint no longer applies.
    else if (couldBecomeHex(typed)) save(shown.color);
    else save(typed.trim());
  }
  function leave() {
    const color = readHex(text);
    if (color) choose(color);
    // Left empty, or holding something that is not a color: back to the color the checkout has. Leaving it
    // would keep the whole checkout from saving, with the reason out of sight once this section is closed.
    else choose(shown.color);
  }

  return (
    <div className="ed-group">
      <span className="ed-label" id={`${name}-label`}>Brand color</span>
      <div className="ed-swatches" role="radiogroup" aria-labelledby={`${name}-label`}>
        {SWATCHES.map((s) => {
          const selected = draftColor.toUpperCase() === s.value;
          return (
            <label key={s.value} className="ed-swatch" data-selected={selected ? "" : undefined} title={s.name} style={{ "--swatch": s.value, color: readableOn(s.value) } as CSSProperties}>
              <input type="radio" className="visually-hidden" name={name} checked={selected} onChange={() => choose(s.value)} />
              <span className="visually-hidden">{s.name}</span>
              {selected ? <CheckIcon /> : null}
            </label>
          );
        })}
      </div>
      <Field label="Hex code of the brand color" hideLabel error={editor.errorFor("branding.color")} hint={contrastNote(shown.color, shown.theme) ?? undefined}>
        {({ id, describedBy, invalid }) => (
          <span className="ed-affix ed-color" data-invalid={invalid ? "" : undefined}>
            <label className="ed-color-well" style={{ "--swatch": shown.color } as CSSProperties} title="Pick any color">
              <span className="visually-hidden">Pick any color</span>
              <input type="color" value={shown.color.toLowerCase()} onChange={(e) => choose(e.target.value.toUpperCase())} />
            </label>
            <input
              className="ed-input" type="text" id={id} value={text} maxLength={9} spellCheck={false} autoComplete="off" autoCapitalize="characters"
              placeholder="#0F62FE" aria-invalid={invalid} aria-describedby={describedBy}
              onChange={(e) => type(e.target.value)} onBlur={leave}
            />
          </span>
        )}
      </Field>
    </div>
  );
}

/* ---------- Tiles: font, layout ---------- */

type Tile<T extends string> = {
  value: T; label: string; art: ReactNode;
  /** The typeface of a tile that stands for a font. */
  fontFamily?: string;
};

/** A few choices shown as pictures with their names underneath. Radio buttons, so the arrow keys move between them. */
function Tiles<T extends string>({ label, value, tiles, onChange, style }: {
  label: string; value: T; tiles: Tile<T>[]; onChange: (value: T) => void; style?: CSSProperties;
}) {
  const name = useId();
  return (
    <div className="ed-group">
      <span className="ed-label" id={`${name}-label`}>{label}</span>
      <div className="ed-tiles" data-count={tiles.length} role="radiogroup" aria-labelledby={`${name}-label`} style={style}>
        {tiles.map((t) => (
          <label key={t.value} className="ed-tile" data-selected={t.value === value ? "" : undefined} style={t.fontFamily ? { fontFamily: t.fontFamily } : undefined}>
            <input type="radio" className="visually-hidden" name={name} checked={t.value === value} onChange={() => onChange(t.value)} />
            <span className="ed-tile-art" aria-hidden="true">{t.art}</span>
            <span className="ed-tile-name">{t.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** Loads every font the picker offers, so each option can be shown in its own typeface. */
function useFonts() {
  // The list is a constant, so the same hooks run in the same order on every render.
  for (const font of FONTS) useGoogleFont(font);
}

const diagram = { width: 68, height: 46, viewBox: "0 0 68 46", fill: "none" } as const;
const frame = { x: 0.5, y: 0.5, width: 67, height: 45, rx: 4.5, stroke: "var(--ed-edge)" } as const;
const text = { fill: "var(--ed-ink)", opacity: 0.55 } as const;
const input = { fill: "var(--ed-ink)", opacity: 0.2 } as const;

/**
 * The three layouts as small diagrams, drawn in the checkout's own colors: the brand color where a checkout
 * uses it, and the light or dark page it sits on.
 */
const LAYOUTS: Tile<Branding["layout"]>[] = [
  {
    value: "split", label: "Split",
    art: (
      <svg {...diagram}>
        <rect {...frame} fill="var(--ed-page)" />
        <path d="M1 5a4 4 0 014-4h29v44H5a4 4 0 01-4-4z" fill="var(--ed-brand)" />
        <rect x="9" y="12" width="14" height="3" rx="1.5" fill="var(--ed-on-brand)" opacity="0.9" />
        <rect x="9" y="19" width="19" height="5" rx="2" fill="var(--ed-on-brand)" opacity="0.9" />
        <rect x="41" y="11" width="19" height="5" rx="1.5" {...input} />
        <rect x="41" y="19" width="19" height="5" rx="1.5" {...input} />
        <rect x="41" y="29" width="19" height="6" rx="2" fill="var(--ed-brand)" />
      </svg>
    ),
  },
  {
    value: "centered", label: "Centered",
    art: (
      <svg {...diagram}>
        <rect {...frame} fill="var(--ed-surface)" />
        <rect x="19.5" y="4.5" width="29" height="37" rx="3" fill="var(--ed-page)" stroke="var(--ed-edge)" />
        <rect x="24" y="9" width="11" height="3" rx="1.5" {...text} />
        <rect x="24" y="14.5" width="16" height="4.5" rx="1.5" {...text} />
        <rect x="24" y="23" width="20" height="4" rx="1.5" {...input} />
        <rect x="24" y="32" width="20" height="5" rx="2" fill="var(--ed-brand)" />
      </svg>
    ),
  },
  {
    value: "compact", label: "Compact",
    art: (
      <svg {...diagram}>
        <rect {...frame} fill="var(--ed-surface)" />
        <rect x="22.5" y="9.5" width="23" height="27" rx="3" fill="var(--ed-page)" stroke="var(--ed-edge)" />
        <rect x="26.5" y="14" width="10" height="3" rx="1.5" {...text} />
        <rect x="26.5" y="20" width="15" height="4" rx="1.5" {...input} />
        <rect x="26.5" y="27.5" width="15" height="5" rx="2" fill="var(--ed-brand)" />
      </svg>
    ),
  },
];

/* ---------- Corners, appearance ---------- */

const shape = { width: 18, height: 12, viewBox: "0 0 18 12", fill: "none", "aria-hidden": true } as const;
const Shape = ({ radius }: { radius: number }) => (
  <svg {...shape}><rect x="1" y="1" width="16" height="10" rx={radius} stroke="currentColor" strokeWidth="1.5" /></svg>
);
const CORNERS: Option<Branding["corners"]>[] = [
  { value: "sharp", label: "Sharp", mark: <Shape radius={0.75} /> },
  { value: "rounded", label: "Rounded", mark: <Shape radius={3} /> },
  { value: "pill", label: "Pill", mark: <Shape radius={5} /> },
];

const small = { width: 14, height: 14, viewBox: "0 0 14 14", fill: "none", "aria-hidden": true } as const;
const THEMES: Option<Branding["theme"]>[] = [
  {
    value: "light", label: "Light",
    mark: <svg {...small}><circle cx="7" cy="7" r="2.6" {...stroke} /><path d="M7 1.25v1.5M7 11.25v1.5M1.25 7h1.5M11.25 7h1.5M2.95 2.95L4 4M10 10l1.05 1.05M2.95 11.05L4 10M10 4l1.05-1.05" {...stroke} /></svg>,
  },
  {
    value: "dark", label: "Dark",
    mark: <svg {...small}><path d="M12 8.4A5.25 5.25 0 015.6 2a5.25 5.25 0 106.4 6.4z" {...stroke} /></svg>,
  },
];

/* ---------- The section ---------- */

/** "Branding": the logo, color, type and shape that make the checkout the merchant's own. */
export function BrandingSection({ editor }: { editor: BrandingEditor }) {
  const branding = editor.config!.branding;
  const shown = editor.validConfig!.branding;
  const set = (mutate: (branding: Branding) => void) => editor.update((draft) => { mutate(draft.branding); });
  useFonts();

  const fonts: Tile<Branding["font"]>[] = FONTS.map((font) => ({
    value: font, label: font, art: "Ag",
    // The same stack the checkout uses, so a font that is slow to arrive falls back the same way.
    fontFamily: themeVars({ ...shown, font })["--font"],
  }));
  const theme = themeVars(shown);
  const colors = {
    "--ed-brand": theme["--brand"], "--ed-on-brand": theme["--on-brand"], "--ed-page": theme["--bg"],
    "--ed-surface": theme["--surface"], "--ed-ink": theme["--text"],
    // The outline of a dark diagram is the tile's own border color: the dark theme's would vanish on the white tile.
    "--ed-edge": shown.theme === "dark" ? theme["--bg"] : "var(--m-border-strong)",
  } as CSSProperties;

  return (
    <div className="ed-stack">
      <LogoField editor={editor} />
      <ColorField editor={editor} />
      <Tiles label="Font" value={branding.font} tiles={fonts} onChange={(font) => set((b) => { b.font = font; })} />
      <Segmented layout="stack" label="Corners" value={branding.corners} options={CORNERS} onChange={(corners) => set((b) => { b.corners = corners; })} />
      <Segmented layout="stack" label="Appearance" value={branding.theme} options={THEMES} onChange={(theme) => set((b) => { b.theme = theme; })} />
      <Tiles label="Layout" value={branding.layout} tiles={LAYOUTS} style={colors} onChange={(layout) => set((b) => { b.layout = layout; })} />
    </div>
  );
}

/**
 * The new agent's design guide (only admins get the new agent until its
 * release; web/src/server/desktop-cloud/worker.ts). Everything else is
 * design.ts: only the guide's text differs. On release day this text replaces
 * DESIGN_GUIDE in design.ts and this file goes.
 */
import { STYLE_PACK_GUIDE_LINES } from './design-style-pack-catalog-v2'
import {
  DESIGN_EXAMPLE,
  DESIGN_LIBRARY_IDS,
  DESIGN_LIMITS,
  DESIGN_WEB_FONTS,
  FONT_IDS,
  ICON_NAMES,
  INTERACTION_ACTIONS,
  LINK_KINDS,
  PLACEHOLDERS,
  TEXT_STYLES,
  TRANSITIONS,
  VARIABLE_TYPES,
} from './design'

export * from './design'

const LIBRARY_IDS_FOR_GUIDE = DESIGN_LIBRARY_IDS.join(', ')

export const DESIGN_GUIDE = `Design (kind "design"): mockups, landing pages, app screens, wireframes, posters and social posts as ONE JSON object of artboards ("boards"). Declarative data drawn by Freebuff's renderer: no HTML, CSS or script. Every object is strict (an unknown key is refused).

{ "version": 1, "title": "..." (1-200), "tokens"?: Tokens, "styles"?: Styles, "pages"?: [Page, ...] (1-${DESIGN_LIMITS.maxPages}), "boards": [Board, ...] (<= ${DESIGN_LIMITS.maxBoards}), "notes"?: [Note, ...] (<= ${DESIGN_LIMITS.maxNotes}), "startBoard"?: board id (where Present and the prototype start; default the first board), "variables"?, "data"?, "system"?, "installedSystems"?, "links"? (round 5, below) }
Tokens: { "colors": { "<name>": "#rrggbb" | "#rrggbbaa" } (<= ${DESIGN_LIMITS.maxTokens}; names lowercase-kebab; 8 digits add alpha), "fonts"?: { "heading": FontId, "body": FontId, "mono"?: FontId (the mono text style) }, "radius"?: px (buttons and inputs, default 8), "spacingUnit"?: px (default 8) }
  FontId: system stacks ${FONT_IDS.join(', ')}; or web fonts ${DESIGN_WEB_FONTS.join(', ')}. The renderer's defaults read these colour names: background, surface, text, muted, border, primary, on-primary.
Styles (shared, applied by reference; editing one restyles every user): { "text"?: [{ "id", "name", "style": TextStyle, "fontSize"?, "weight"?, "lineHeight"?, "letterSpacing"?, "color"? }], "fills"?: [{ "id", "name", "fill": colour, "gradient"?: Gradient }] } (<= ${DESIGN_LIMITS.maxStyles} each). A text node applies one with "textStyle": "<id>", a frame or shape with "fillStyle": "<id>"; the style's fields win over the node's own.
Board: { "id", "title" (1-120), "x", "y", "w" (64-4096), "h" (64-8192), "background"?: colour, "page"?: page id, "device"?: "phone" | "tablet" (a bezel around the board on the canvas and in Present; never exported), "breakpoints"?: [{ "id", "title", "w", "h"? }] (<= ${DESIGN_LIMITS.maxBreakpoints}; more widths this board designs for, e.g. {"id":"mobile","title":"Mobile","w":390,"h":844}), "guides"?: { "x"?: [px], "y"?: [px] } (ruler guides, editor only), "layoutGrid"?: { "columns", "gutter", "margin" } (a column grid drawn in the editor only), "root": a frame that fills the board }
  Responsive: with "breakpoints", any node may carry "responsive": { "<breakpoint id>": { "hidden"?, "x"?, "y"?, "w"?, "h"?, "layout"?, "gap"?, "padding"?, "columns"?, "align"?, "justify"?, "wrap"?, "style"?, "fontSize"?, "weight"?, "size"?, "colSpan"?, "rowSpan"? } }: at that width the board is drawn at the breakpoint's size with those values (keys a node type lacks are ignored). Breakpoints are drawn in the editor (its width switcher), checked by Checks and used by code export; a share link, its Present and the thumbnails draw every board at its base size only. So a phone layout the user will see or share is its own phone board (below); add a breakpoint when they ask for one responsive board or for code.
  Constraints: a child of an absolute frame may carry "constraints": { "h"?: left|right|leftRight|center|scale, "v"?: top|bottom|topBottom|center|scale } (default left/top): how it follows when the frame or board resizes, and across breakpoints (a badge pinned "right"/"bottom", a header bar "leftRight").
Note: { "id", "x", "y", "w"?, "text", "kind": "title" | "note", "page"?: page id } — canvas labels outside boards (a "title" above a row of boards).
Page: { "id", "title" (1-80) } — each page is its own canvas (e.g. "Marketing site", "App flows", "Components"). No "pages" means one page; a board or note without "page" sits on the first page. Only name a page that "pages" declares. Board x/y are per page: each page's boards start near (0, 0).
A colour field takes a token name (preferred), a hex ("#0f172a", "#fff", "#0f172a80") or "transparent". A token name must be declared in tokens.colors.
Ids are unique across the whole design (boards, nodes and notes): 1-64 letters, digits, - or _, starting with a letter or digit. Prefix them per board ("d-hero", "p-hero").

Nodes (every node: "id", "name"? (layers label), "hidden"?, "opacity"? (0-1), "rotate"?: degrees (-360-360, about the centre; the layout box stays unrotated), "colSpan"?/"rowSpan"?: 1-12 grid tracks (only inside a "grid" frame, clamped to its columns at each breakpoint), and "x"/"y" only inside an absolute frame or when pinned):
  Pinned: "absolute": true takes a node out of its stack or grid's flow and places it "x"/"y" px from the parent's "anchor" corner (top-left | top-right | bottom-left | bottom-right; default top-left): a badge on a card, a close button on a modal. The parent keeps its layout.
- frame: { "layout": "stack-v" | "stack-h" | "grid" | "absolute", "children": [...] (<= ${DESIGN_LIMITS.maxChildren}), "gap"?, "padding"?: n | [vertical, horizontal] | [top, right, bottom, left], "align"?: start|center|end|stretch (cross axis), "justify"?: start|center|end|between|around|evenly (main axis), "wrap"?, "rowGap"? (the gap between wrapped rows), "columns"? (grid, 1-12 equal tracks), "rows"? (grid, 1-12 equal row tracks; default auto), "w"?, "h"?, "minW"?/"maxW"?/"minH"?/"maxH"?: px bounds on a fill or hug size (a "fill" column capped at maxW 720 stays readable on a wide board), "grow"?, "fill"?, "stroke"?, "strokeWidth"?, "radius"?: px | [tl, tr, br, bl], "shadow"?: none|sm|md|lg|xl|inner | [ShadowLayer, ...] (1-${DESIGN_LIMITS.maxShadowLayers}), "backdropBlur"?: px (0-64, frosted glass: blurs what is behind; pair with a translucent fill like "#ffffff99"), "clip"?, "linkTo"?: board id, "gradient"?: Gradient, "fillImage"?: { "src", "fit"?: cover|contain }, "strokeSides"?: ["top"|"right"|"bottom"|"left", ...] (default all), "blur"?: px (layer blur, 0-64), "aspect"?: width/height (0.1-10, e.g. 1.7778 for 16:9; the free axis follows), "component"?: true, "instanceOf"?: main id, "overrides"?: {...}, "fillStyle"? }
  ShadowLayer: { "x": -64-64, "y": -64-64, "blur": 0-128, "spread"?: -64-64, "color": colour, "inset"?: bool }. blur 0 is a hard offset shadow; x 0, y 0 and a big blur is a glow. The colour usually needs alpha: with a system or style pack installed, name a translucent token (its shadow token, or add one, e.g. "shadow": "#0f172a26" in tokens.colors); only without a system write a raw 8-digit hex.
  Gradient: { "from": colour, "to": colour, "angle"?: degrees (180 = top to bottom, the default), "kind"?: linear|radial, "stops"?: [{ "color", "at": 0-1 }, ...] (2-${DESIGN_LIMITS.maxGradientStops}; they win over from/to, but keep from/to as the first and last colours), "center"?: [x, y] (0-1, radial only) }, drawn over "fill". fillImage is drawn over both; its src is an "/_asset/<id>" like an image's (an https one never loads on a share link), and keep a fill colour under it.
- text: { "text" (<= 2000), "style": ${TEXT_STYLES.join('|')}, "color"?, "weight"?: 300|400|500|600|700|800, "align"?: start|center|end, "maxLines"?, "w"?, "decoration"?: underline|line-through, "letterSpacing"?: px added to the style's (-10-40), "lineHeight"?: multiple of the size (0.8-3), "fontSize"?: px replacing the style's size, "textStyle"?: shared text style id }
  Sizes: display 64, h1 44, h2 32, h3 20, body 16, small 14, caption 12 (semibold, spaced; write it in capitals), mono 14. Headings use tokens.fonts.heading.
- image: { "src": "/_asset/<id>" | "placeholder": ${PLACEHOLDERS.join('|')} (exactly one), "alt", "w"?, "h"?, "radius"?: px | [tl, tr, br, bl], "fit"?: cover|contain, "aspect"?, "focus"?: [x, y] (0-1, the point kept in view when cropped), "zoom"?: 1-4 (crop by zooming in) }. Prefer placeholders: they always render and export. For a real picture from the web, call import_artifact_image first and use the "/_asset/<id>" ref it returns (read_artifact lists the design's assets); never hotlink an https:// URL: readers see a placeholder instead of it, and Checks flags it.
- icon: { "icon": one of ${ICON_NAMES.join(', ')}; "size"?, "color"? }
- button: { "label" (1-80), "variant": primary|secondary|ghost, "size"?: sm|md|lg, "icon"?, "w"?, "linkTo"? } (an arrow-* or chevron-* icon sits after the label, others before it)
- input: { "kind": text|search|select|checkbox|toggle, "label"?, "placeholder"?, "value"?, "checked"?, "w"? } (drawn in the editor; in Present it works: fields take typing, toggles toggle, a select offers the options of the choice variable its "bind.value" names)
- divider: { "color"? } (a 1px rule)
- shape: { "kind": rect|ellipse|line|arrow|polygon|star|path, "w", "h", "fill"?, "stroke"?, "strokeWidth"?, "radius"? (a [tl, tr, br, bl] tuple on rect only), "gradient"?, "blur"?, "aspect"?, "fillStyle"? }. Vectors: polygon "sides" (3-24, default 6); star "sides" (points, default 5) and "innerRatio" (0.1-0.95); path "vertices": [[x, y], ...] (2-${DESIGN_LIMITS.maxVertices} points as 0-1 shares of the w×h box) and "closed"? (filled when closed, else a stroked line); arrow points left to right across its box.
w/h are px, "fill" (take the parent's remaining space) or "hug" (fit content, the default). linkTo makes a click-through prototype in Present; with it, "transition"?: ${TRANSITIONS.join('|')} (default instant) on a frame or button sets how Present moves there (slide-left for forward in a flow, slide-right for back, slide-up for a sheet or modal, dissolve for a tab switch).

Components (reuse one design across boards):
- A MAIN component is a frame with "component": true (its "name" is the component's name), on any board or page; a "Components" page is a good home for them.
- An INSTANCE is a frame with "instanceOf": "<main id>" and "children": [] (layout is ignored; give the main's): it draws the main, so editing the main updates every instance. The instance keeps its own x/y/w/h/grow/hidden/name/linkTo.
- "overrides": { "<node id inside the main>": { "text"?, "label"?, "src"?, "placeholder"?, "alt"? } } changes content only: a text's text, a button's label, an image's src/placeholder/alt. Styling comes from the main. An override for a node the main no longer has is ignored.
- A main cannot contain an instance of itself (directly or through another component). Removing a main detaches its instances (they become plain frames with the overrides baked in).
- Variants: name mains "<Group> / <Variant>" ("Button / Primary", "Button / Secondary", "Card / Compact") and keep their inner layer names alike; swapInstance moves an instance between them and its overrides follow by node id, then layer name, then position.
- Built-in library (insert with insertComponent "library"; plain nodes with fresh ids, phone variant on boards under 600 wide): ${LIBRARY_IDS_FOR_GUIDE}.
Limits: depth ${DESIGN_LIMITS.maxDepth}, ${DESIGN_LIMITS.maxNodesPerBoard} nodes per board, ${DESIGN_LIMITS.maxNodes} in all, ${DESIGN_LIMITS.maxExpandedNodesPerBoard} drawn per board once instances expand, 1 MB of JSON.

Make a new design look designed (these rules are for building; they never license restyling a design the user already has):
- Spacing: only multiples of the spacing unit, from the scale 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. Small gaps inside a group (8-16), larger between groups (24-48), largest between sections (64-128). Desktop sections pad [96, 120], phone [48, 24]. Generous white space beats borders.
- Type: one display or h1 per screen, then h2 for sections, h3 for card titles, body for copy, small/caption for meta. At most three sizes in one block. Cap line length with w (480-640 for body copy on desktop); never break lines by hand. Use muted for secondary text, not a smaller size alone.
- Colour: a restrained palette in tokens — neutrals (background, surface, text, muted, border), ONE brand primary with on-primary, at most one accent. Every colour field names a token. Surfaces (cards) are surface or background with a border token or a sm shadow, not both heavy. Check contrast: text on primary uses on-primary.
- Layout: a page is a stack-v root of full-width sections (w "fill"), each with a centred inner column. Card rows are a grid (columns 3 on desktop, 1 on phone; gap 24). absolute only for free compositions (posters, overlapping badges).
- Hierarchy: one primary button per view; secondary or ghost for the rest. Align edges: siblings share a left edge or a centre line.
- Accessibility (the editor's Checks tab flags these, and the user can ask you to fix them): text contrast at least 4.5:1 against its fill (3:1 at 24px+ or bold 18.66px+), so muted text on surface must still pass; buttons on phone boards size md or lg (40px+ tall); real images get alt text.
- Copy: real, specific copy for the product the user described: a concrete headline, a one-sentence lede, real feature names, plausible numbers and names. Never lorem ipsum, "Feature 1" or "Title here".
- Responsive: for a website or landing page make ONE desktop board (1440 wide) with a "mobile" breakpoint (390x844) and "responsive" overrides (see Board above); use a separate phone board only when the phone screen's content really differs. On phone, stack-h rows become stack-v, grids go to 1 column, display becomes h1, buttons go w "fill". Mark a web page "fluid": true so Present reflows it to the viewer's width. Other sizes: tablet 768x1024, poster 1080x1350, social square 1080x1080; a long page is one tall board (1440 x 3200 is fine). An app flow is a row of phone boards linked with linkTo.

Example (one hero, desktop and phone, as two boards for brevity; prefer a breakpoint as above): ${JSON.stringify(DESIGN_EXAMPLE)}

Round 5 (all optional; declarative, validated and capped — no code anywhere):
- Variables (levers, the design's "data-props"): "variables": [{ "id", "name", "type": ${VARIABLE_TYPES.join('|')}, "value", "options"? (choice), "board"? (a per-board lever) }] (<= ${DESIGN_LIMITS.maxVariables}). The user moves them in the Props tab.
- Holes: "{{<variable id>}}" in any text, label, placeholder, value or alt is filled with the variable's value; "{{item.<field>}}" with the current repeat row's field. An unknown name stays as written.
- showIf on any node: { "variable", "equals"?, "not"? } — drawn only while it matches (truthy without equals).
- bind on any node: { "text"|"label"|"src"|"alt"|"fill"|"color"|"checked"|"value"|"placeholder": "<variable id>" | "item.<field>" } — the field takes that value. A toggle with "bind": {"checked": "<boolean var>"} drives every showIf on it in Present.
- Data lists: "data": [{ "id", "name", "fields": ["name", "role"], "rows": [{ "name": "Ada", "role": "Eng" }, ...] (<= ${DESIGN_LIMITS.maxDataRows}) }] (<= ${DESIGN_LIMITS.maxDataLists}). A frame with "repeat": { "data": "<list id>", "limit"? } draws its children once per row (cards, table rows, feeds); write the children once, with item holes or bindings.
- Interactions on any node: "interactions": [{ "action": ${INTERACTION_ACTIONS.join('|')}, "target"?, "value"?, "transition"? }] (<= ${DESIGN_LIMITS.maxInteractions}), run in order on click in Present: navigate (target board), back, overlay (target board shown over the current one: modals, sheets), closeOverlay, toggle/show/hide (target node), setVariant (target instance, value a main id), setVariable (target variable, value; a boolean flips without one). They win over linkTo on the same node.
- Hover and pressed: an instance of "<Group> / <Variant>" shows "<Group> / <Variant> Hover" (and "… Pressed") while hovered (pressed) in Present when those mains exist; plain buttons darken on their own.
- Themes: "tokens": { "themes": { "dark": { "<token>": "#hex" } } } and a board's "theme": "dark" draws it with the dark values. Board "focusOrder": [node ids] sets the keyboard order in Present.
- Vectors: a path shape's "curves": [[c1x, c1y, c2x, c2y] | null per segment] (box shares) makes curved segments; gradients take "kind": "radial".
- Design systems: "system": { "name", "version"?, "description"?, "guidelines"?, "components"?: [main ids] } publishes this design's tokens (light and dark), spacing ("tokens.spacingScale": [px...]), text and fill styles and main components. Another design installs it by reference (installSystem below): copies with "ds-<name>-" ids on their own page, recorded in "installedSystems" with the source artifact and revision; with a system installed or declared, Checks also flags colours, spacing and type off the system.
- Style packs: built-in design systems for a new design. Pick one that fits the brief (product, audience, mood); a style the user names wins; if the brief gives no look, offer 2-3 by name and ask. Install it first (installStylePack below), then build every screen from its components as instances ("Button / Primary", "Card / Default", "Nav / Top", ...), its text styles and its tokens, never hand-drawn look-alikes. Follow its rules: the install result and read_artifact give them. Packs:
${STYLE_PACK_GUIDE_LINES}
- Link cards: "links": [{ "id", "artifactId", "kind": ${LINK_KINDS.join('|')}, "title", "x", "y", "page"?, "note"? }] — cards on the canvas linking artifacts made from this design (a deck, a doc); never exported.

Editing a design the user has shaped:
- A vague look request ("make it pop", "make it nicer", "clean it up") gets 2-3 concrete options (e.g. a bolder headline size, one accent colour on the buttons, more section spacing) and a question; write nothing until they pick.
- Keep every choice made earlier in the chat (fonts, colours, tokens, images, layout the user asked for or approved) unless they ask to change that one. Never replace the token set, apply a starter kit or install a style pack unless they ask for a new look.
- Each request sets its own scope: touch only the board(s) it names. When it names none, an element on several boards ("the headline", "the product image") changes on all of them, or ask which; the board an earlier request named does not carry over. A token change restyles every node that uses it (the radius token rounds every button): name everything else it changes, or ask first when that is more than they asked for.
- Report the result from what your writes changed: every board, token, node added, replaced or removed.

Editing a stored design: edit_artifact with patch, a list of ops applied in order and then validated as a whole (any failure changes nothing):
- {"op":"addBoard","board":{...},"after"?:"<board id>"} (x and y may be left out: it goes 120 to the right of the rightmost board on its page)
- {"op":"replaceBoard","board":{...}} (rewrites the board with that id; the usual way to redo one screen)
- {"op":"removeBoard","id":"<board id>"} (links to it are removed too; instances of its main components are detached)
- {"op":"replaceNode","boardId":"...","nodeId":"...","node":{...}} (a board's root can only become another frame)
- {"op":"updateNode","boardId":"...","nodeId":"...","props":{"text":"...","color":"primary"}} (merges; null removes an optional field; id and type never change)
- {"op":"insertNode","boardId":"...","parentId":"<frame id>","index"?:0,"node":{...}} (no index: at the end; a node sent without an id gets one, returned in the result's createdIds)
- {"op":"removeNode","boardId":"...","nodeId":"..."} (never the root; instances of a main inside it are detached)
- {"op":"moveNode","boardId":"...","nodeId":"...","toBoardId"?:"...","parentId":"<frame id>","index"?:0,"x"?,"y"?} (reorder or move into another frame or board; index counts the target's children before the move; x/y for an absolute target)
- {"op":"addPage","page":{"id":"...","title":"..."},"after"?:"<page id>"} (the first call turns the one implicit page into "Page 1" holding every existing board)
- {"op":"renamePage","id":"<page id>","title":"..."}   - {"op":"removePage","id":"<page id>"} (removes its boards and notes; never the last page)
- {"op":"moveBoardToPage","boardId":"...","pageId":"..."} (placed in free space on that page)
- {"op":"insertComponent","boardId":"...","parentId":"<frame id>","index"?:0, "library":"<library id>" | "instanceOf":"<main id>", "overrides"?:{...}, "id"?:"...", "compact"?:bool} (exactly one of library or instanceOf)
- {"op":"swapInstance","boardId":"...","nodeId":"<instance id>","instanceOf":"<main id>"} (point an instance at another main, e.g. a variant; overrides carried across)
- {"op":"setTokens","tokens":{...}} (replaces all tokens; to change one colour use set on "/tokens/colors/primary")
- {"op":"applyStarterKit","kit":"clean"|"editorial"|"playful"} (a tasteful token set and type scale: its colours join the tokens, its fonts/radius/spacing replace them, its text styles "display", "heading", "title", "body", "meta" are added or replaced)
- {"op":"setStyle","kind":"text"|"fill","style":{...}} (adds a shared style or replaces the one with that id)   - {"op":"removeStyle","kind":"text"|"fill","id":"..."} (users keep its look, baked in)
- {"op":"applyStyle","boardId":"...","nodeId":"...","kind":"text"|"fill","styleId":"..."|null} (null detaches: the values stay on the node)
- {"op":"setResponsive","boardId":"...","nodeId":"...","breakpoint":"<id>","props":{...}} (merges the node's override at a breakpoint the board declares; null removes a key)
- {"op":"updateBoard","id":"<board id>","props":{...}} (merges board fields: title, background, device, breakpoints, guides, layoutGrid, w/h (absolute children follow their constraints); never id, root or page; null removes)
- {"op":"moveBoard","id":"<board id>","x":...,"y":...}   - {"op":"setStartBoard","boardId":"..."|null}
- {"op":"detachInstance","boardId":"...","nodeId":"<instance id>"} (the instance becomes a plain frame with its overrides baked in)
- {"op":"addNote","note":{...}}   - {"op":"updateNote","id":"...","props":{...}} (null removes a field)   - {"op":"removeNote","id":"..."}
- Round 5: {"op":"setVariable","variable":{...}} (adds or replaces by id)   - {"op":"setVariableValue","id":"...","value":...}   - {"op":"removeVariable","id":"..."} (showIf, bindings and interactions naming it go too)
- {"op":"setDataList","list":{...}}   - {"op":"removeDataList","id":"..."} (repeats of it stop repeating)
- {"op":"setInteractions","boardId":"...","nodeId":"...","interactions":[...]} ([] clears). showIf, bind, repeat, focus, zoom, curves, theme, fluid and focusOrder are ordinary fields for updateNode / updateBoard.
- {"op":"setThemeColors","theme":"dark","colors":{"background":"#0b0b0f","text":null}} (null removes a dark value)
- {"op":"setSystem","system":{...}|null} (publish this design as a design system, or stop)
- {"op":"installSystem","artifactId":"<source design id>","revision":<its revision>,"sourceDesign":<its body JSON, as read_artifact returned it>} (the source must declare "system"; list_artifacts kind design finds it; or pass just "fromArtifact":"<source design id>" instead of those three and it is read for you at its current revision; updateSystem takes it too)   - {"op":"updateSystem","id":"<installed id>","artifactId":"...","revision":...,"sourceDesign":...} (re-copies over the same ids: instances follow)   - {"op":"removeSystem","id":"..."}
- {"op":"installStylePack","pack":"<pack id>"} (its tokens win over the design's; its text styles and components go on their own page. The same pack again updates it in place. A different pack swaps the look and keeps the layout: instances and styles move to the new pack, and the old pack's components page goes, with anything added to its board. removeSystem drops the components but keeps the pack's tokens and styles; to undo a pack fully, restore the revision before it)
- {"op":"addLinkCard","link":{...}}   - {"op":"removeLinkCard","id":"..."}
- {"op":"addPath","boardId":"...","parentId"?:"<frame id>","points":[[x,y],...] (board px, 2-${DESIGN_LIMITS.maxVertices}),"curves"?:[[c1x,c1y,c2x,c2y]|null,...],"closed"?,"fill"?,"stroke"?,"strokeWidth"?,"name"?,"id"?} (a pen path; pinned over a stack, placed in an absolute frame)
- {"op":"pruneReferences"} (drops showIf, bindings, interactions and focus entries that name something removed; run it after removeNode or removeBoard when a node had interactions pointing at it)
- generic {"op":"set"|"insert"|"remove","path":"/boards/0/title","value":...} on a JSON pointer.
read_artifact's summary lists each page, each board with its size and page, and an outline of its nodes by id (main components and instances marked).
The user can export a board as PNG (1x/2x), SVG, PNG/SVG zips of a page's boards, a PDF of the current page or all pages (vector, by printing), the tokens as CSS/JSON/Tailwind, a design system as a package (tokens + React components with variants as a prop), and copy a board or a main component as React + Tailwind or HTML + CSS generated from this tree: name layers ("name") and use stacks and grids rather than absolute placement so that code reads well.`

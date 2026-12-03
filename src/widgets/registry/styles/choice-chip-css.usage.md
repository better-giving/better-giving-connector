# choice-chip-css

Registry item `choice-chip-css` (files: `styles/choice-chip-css.css`; depends on `variables`). Plain CSS: no Tailwind. The look of the React `choice-chip` item.

## Markup contract

Import `styles/variables.css` and `styles/choice-chip-css.css`.

```html
<div class="ds-choice-chips" role="radiogroup" aria-label="Gift amount">
  <button type="button" role="radio" class="ds-choice-chip" aria-checked="false" tabindex="-1">$25</button>
  <button type="button" role="radio" class="ds-choice-chip" aria-checked="true" tabindex="0">$50</button>
  <button type="button" role="radio" class="ds-choice-chip" aria-checked="false" tabindex="-1">$100</button>
</div>
```

- `ds-choice-chips` is the group: chips 8px apart, wrapping.
- `ds-choice-chip` is each chip. `aria-checked="true"` draws it checked and `disabled` draws it disabled; the stylesheet reads both.

## States

At rest a pill at least 36px high with a 1px gray-7 edge on `--surface`, `text-sm` bold. Hover takes the gray-3 fill and a gray-8 edge, a press gray-4. Checked is the `--primary` fill and edge with a `--primary-fg` label, `--primary-hover` on hover. Focus-visible draws a 2px `--ring` outline 2px out. Disabled, checked or not, is the gray-3 fill, a `--hairline` edge, gray-11 text and the not-allowed cursor. Hover applies only where the pointer can hover, so a tapped chip does not keep it. Under forced colors (Windows High Contrast) the checked chip takes the system `Highlight` fill and edge and `HighlightText` label.

## Accessibility

The keyboard is yours to wire; the stylesheet draws only the look.

- One tab stop: `tabindex="0"` on the checked chip, or on the first enabled chip when none is checked, and `tabindex="-1"` on the rest.
- Right and Down move to the next chip and Left and Up to the previous, wrapping at both ends and skipping a disabled chip; each move sets `aria-checked="true"` on the chip it lands on, `"false"` on the one it left, and moves the `tabindex="0"`.
- Name the group with `aria-label`.

## Theming

Reads roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size, weight and easing Tailwind owns are declared on the classes as `--ds-*` with the same values. The spacing step and type size are in rem, so the chips follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).

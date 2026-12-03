# amount-chips-css

Registry item `amount-chips-css` (files: `styles/amount-chips-css.css`; depends on `variables` and `radio-card-css`). Plain CSS: no Tailwind. The look of the React `amount-chips` item.

## Markup contract

Import `styles/variables.css` and `styles/amount-chips-css.css`; for the "on" state, `styles/radio-card-css.css` too (the `radio-card-css` item).

```html
<div class="ds-radio-card">
  <div class="ds-radio-card-cover"><img src="champion.jpg" alt=""></div>
  <div class="ds-radio-card-body">
    <span class="ds-radio-card-title" id="tier-champion">Champion</span>
    <div class="ds-radio-card-desc" id="tier-champion-desc">
      <span id="tier-champion-amounts" hidden>Gift amounts</span>
      <ul class="ds-amount-chips" aria-labelledby="tier-champion-amounts">
        <li class="ds-amount-chip">$25</li>
        <li class="ds-amount-chip">$50</li>
        <li class="ds-amount-chip">$250</li>
      </ul>
    </div>
  </div>
  <input type="radio" name="tier" value="champion" aria-labelledby="tier-champion" aria-describedby="tier-champion-desc">
</div>
```

- `ds-amount-chips` is the `<ul>`: no bullets, chips 6px apart, wrapping.
- `ds-amount-chip` is each `<li>`: a pill with a 1px gray-7 edge on `--surface`, gray-12 text at 12px bold, 1px by 10px padding.
- Inside a checked `ds-radio-card` (`:has(:checked)`) every chip turns on: the `--secondary` fill, an accent-8 edge and accent-11 text. Outside one they stay at rest.

## Accessibility

- Name the list "Gift amounts" through `aria-labelledby`, pointing at a `hidden` `<span>` beside it, never with `aria-label`. It is read-only: no chip takes focus.
- In a card, point the card's input at the description holding the list with `aria-describedby`. The radio is then described by the amounts ("$25 $50 $250"): inside an `aria-describedby` a nested `aria-labelledby` is skipped, but an `aria-label` would be read in place of the amounts.

## Theming

Reads roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size and weight Tailwind owns are declared on the classes as `--ds-*` with the same values. The spacing step and type size are in rem, so the chips follow the reader's browser font size, except the chip's 1px block padding, which stays put like its edge. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).

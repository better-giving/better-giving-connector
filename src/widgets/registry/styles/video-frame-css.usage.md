# video-frame-css

Registry item `video-frame-css` (files: `styles/video-frame-css.css`; depends on `variables`, `button-css` and `spinner-css`). Plain CSS: no Tailwind. The look of the React `video-frame` item.

## Markup contract

Import `styles/variables.css`, `styles/button-css.css`, `styles/spinner-css.css` and `styles/video-frame-css.css`.

```html
<!-- poster: the iframe is not in the page yet -->
<figure class="ds-video-frame">
  <div class="ds-video-frame-box">
    <div class="ds-video-frame-poster"><img src="/posters/clean-up.jpg" alt=""></div>
    <div class="ds-video-frame-scrim"></div>
    <div class="ds-video-frame-center">
      <button type="button" class="ds-btn ds-btn-lg ds-btn-icon ds-btn-primary" aria-label="Play video: Spring clean-up crew, April 12">
        <!-- lucide Play, fill="currentColor", aria-hidden="true" -->
      </button>
    </div>
  </div>
  <figcaption class="ds-video-frame-caption">
    <span>Spring clean-up crew, April 12 · 2:14</span>
    <a class="ds-video-frame-link" href="/videos/clean-up/transcript">Read the transcript</a>
  </figcaption>
</figure>

<!-- pressed: the player, covered until its load event -->
<div class="ds-video-frame-box">
  <iframe class="ds-video-frame-player" src="https://player.example/embed/42?autoplay=1" title="Spring clean-up crew, April 12" loading="lazy" allowfullscreen></iframe>
  <div class="ds-video-frame-center ds-video-frame-loading" role="status" aria-live="polite">
    <span class="ds-spinner" aria-hidden="true"></span>
    Loading video...
  </div>
</div>

<!-- unavailable -->
<div class="ds-video-frame-box ds-video-frame-error" role="alert">
  <div class="ds-video-frame-center">
    <p class="ds-video-frame-error-title">Video unavailable</p>
    <p class="ds-video-frame-error-body">We couldn't load this video.</p>
    <a class="ds-video-frame-link" href="https://video.example/watch/42">Watch on the host site</a>
  </div>
</div>
```

- `ds-video-frame` is the `<figure>`, with no margin; `ds-video-frame-box` the 16:9 box, full width, the card corner, a `--hairline` edge and the `--panel` fill.
- `ds-video-frame-poster` covers the box with its image; `ds-video-frame-scrim` lays `--overlay` over it; `ds-video-frame-center` centers the play button, the loading line or the error, 8px apart.
- `ds-video-frame-player` is the iframe, filling the box. `ds-video-frame-loading` puts the cover on the `--panel` fill with its line in gray-11 at 14px, beside spinner-css's `ds-spinner`, a 20px gray-6 ring with a `--primary` arc turning every 0.8s. Markup written against 1.0, with `ds-video-frame-spinner`, still draws it: spinner-css keeps that name.
- `ds-video-frame-error` takes the `--destructive-subtle` fill and a destructive-6 edge; `ds-video-frame-error-title` is `--destructive-subtle-fg` at 16px semibold, `ds-video-frame-error-body` gray-12 at 14px.
- `ds-video-frame-link` is the link ink at 14px, underlined: the host link and the transcript link.
- `ds-video-frame-caption` sits 12px under the box, gray-11 at 14px, its lines 2px apart.

## States

Your script owns the swap. On the play button's press, replace the poster, scrim and button with the iframe and the loading cover, and move focus to the iframe; on the iframe's `load` event, remove the cover. When the host says the video is gone, draw the error box in place of the box. Under `prefers-reduced-motion` the spinner stands still (`animation: none`). Under forced colors (Windows High Contrast) its ring is drawn in `CanvasText` and its arc in `Highlight`.

## Accessibility

- The play button's `aria-label` names the video and its glyph is `aria-hidden`; the iframe's `title` is the video's name.
- Loading is `role="status"` with `aria-live="polite"`; the error is `role="alert"`.

## Theming

Reads roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes and weight Tailwind owns are declared on the classes as `--ds-*` with the same values; the ring and its loop are spinner-css's. The spacing step and type sizes are in rem, so the frame's states follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The corner comes from `variables` and stays in rem.

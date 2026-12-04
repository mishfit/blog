# Mishochu topic signup

The `mail_signup` shortcode renders website-scoped topic signup for
`mishochu-updates` when `params.mailTopics.enabled` is true. All four personal
signup locations use this shortcode. The separate `creator-experiments` form
keeps its existing list and endpoint.

The Hugo topic flag is enabled for the December 4, 2026 activation. Publish this
configuration only after Mail Management confirms that its Mishochu signup,
catalog and confirmation-delivery gates are ready. Marketing dispatch remains
independently blocked by Mail Management until its worker checks are complete.
To hide the new controls during a coordinated rollback, set
`params.mailTopics.enabled=false`; review backend legacy-list compatibility
before directing readers back to the old form endpoint.

## Form contract

Native URL-encoded POST to
`https://mail-mgmt.nokware.net/api/public/sites/mishochu/subscribe`.
The URL defines the website permission. Fields are `email`, optional `name`,
repeated `topics`, optional `auto_selection=yes`, `daily_limit=1`,
`marketingConsent=yes`, `source`, `source_url`, `form_started_at`, the `company`
honeypot, and Turnstile's `cf-turnstile-response`. The shared first-party tracker
adds `analytics_attribution` when privacy settings permit collection.

Topic slugs are `skating`, `fitness`, `programming`, `content-creation`, and the
`all` marker. Omitted topics or `all` means all Mishochu topics, including future
topics, as the form explains. `all` dominates mixed selections. A subset remains
a subset even with engagement selection enabled. Engagement selection defaults
off. Frequency increases require an explicit later preference change.

The backend owns validation, CAPTCHA, pending consent, confirmation, private
preferences and site/global unsubscribe. Confirmation GET is read-only, with an
explicit confirmation POST. Website unsubscribe revokes every Mishochu topic;
it preserves separately confirmed permissions for other websites. Global
unsubscribe wins across websites. A stale confirmation or preference token
cannot restore a revoked permission.

## Isolated browser verification

Build the checked-in enabled configuration and use a temporary TOML overlay
containing `[params.mailTopics]` and `enabled = false` for the disabled regression
build. Put both output directories outside the checkout. Production builds use
`hugo --minify`.

```powershell
$env:PLAYWRIGHT_MODULE = 'C:/Users/misho/Source/nokware/analytics/node_modules/playwright'
node scripts/verify-topic-signup.cjs <enabled-build> <disabled-build> <artifacts> C:/Users/misho/Source/nokware/analytics/public/nokware.js
```

Every browser request is intercepted. Local build assets and local tracker code
are served in memory. The script captures native POST bodies into
`browser-posts.json`; no CAPTCHA, collector, public signup or mail service is
contacted. Mail Management's isolated HTTP fixture consumes those bodies to
exercise the actual server handlers without delivery. `signup-mobile.png`
provides a mobile review artifact. The shared tracker change in the private
analytics repo must accompany eventual activation so acquisition context reaches
the new endpoint.

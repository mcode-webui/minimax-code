# Plugin detail showcases

> **Scope.** This page describes the marketplace repository's packaging side. This distribution
> contains no `showcases` tooling: there is no `tests/fixtures/showcase-media/`, no
> `tools/validate_marketplace.py` and no `tools/publish_marketplace.py` here. The configuration
> format below is the contract a plugin has to satisfy; the commands in *Validation* are for the
> repository that owns them.

A plugin may add `.minimax-plugin/showcases.json` and raw media files under `showcase/`. The
configuration belongs to the plugin package version: adding, changing, reordering, emptying or
deleting it, and swapping the media, all require bumping the `version` in
`.minimax-plugin/plugin.json`. Manifest schema v1 and `exampleQueries` keep their existing
contract. The two regional repositories each maintain copy in their local language; there is no
language field, and showcases are not edited through the admin console.

```json
{
  "schemaVersion": 1,
  "items": [
    {"id": "copy", "text": "Write product copy", "query": "Write the complete launch copy for this product"},
    {"id": "image", "text": "Generate a promo image", "query": "Generate a promotional image for this product",
     "media": {"type": "image", "path": "showcase/product.webp", "alt": "Product promo image"}},
    {"id": "video", "text": "Make a demo video", "query": "Make a short product demo video",
     "media": {"type": "video", "path": "showcase/product.mp4", "posterPath": "showcase/poster.webp"}}
  ]
}
```

The order of `items` is the display order. Text-only configurations hold at most 3 items; with media
the limit is 10 items, and text items may be mixed in. Each item has one `id`, a display `text`, a
complete `query`, and optionally one `media`. Clicking a case uses the plugin that owns the detail
page and the complete prompt; media is for display only and is never used as an input attachment.
`id` is unique within the plugin, 1 to 64 ASCII characters from letters, digits, `_` and `-`, and
kept when the copy changes. `text` and `query` must be non-empty and are each at most 4,096 Unicode
code points; the optional `alt` is at most 512 code points. As an editing suggestion, short copy
should stay within about 22 Chinese characters or 12 English words, and a professionally reviewed
technical-term case may go to 28 characters or 15 words. These are editorial guidance only.

The configuration accepts the fields above and nothing else; duplicate JSON keys are forbidden and
`schemaVersion` must be the integer 1. The raw configuration file and the compact published JSON are
each at most 256 KiB. `items: null` is invalid; a missing file and an empty array mean different
things:

- No configuration file: the detail page keeps using the old `exampleQueries`.
- `{"schemaVersion":1,"items":[]}`: new clients hide the showcase; to hide it on old clients as
  well, also set the manifest's `exampleQueries` to `[]`.

A media path is relative to the plugin root and must be a non-empty regular file under
`showcase/` obeying the existing portable path rules; URLs, absolute paths, `..`, symlinks and
special files are forbidden. Images and video posters accept PNG, JPEG and WebP only, with the
extension matching the real format. Video accepts MP4/H.264 only, with AAC when there is an audio
track, and every video must configure a `posterPath`. Validation uses a pinned PyAV build to check
the format, the codec and a decodable frame from the bytes in memory; it does not transcode and does
not depend on a system `ffmpeg` command. All files keep obeying the 16 MiB per-file, 64 MiB total
and 64 MiB final-ZIP limits, along with the existing file-count and path limits.

## Packaging and publishing

The configuration and the media enter the ZIP, the `content_digest` and the `archive_sha256` at
their original paths and bytes, with no ignore rules. A content change at the same version is
rejected by the Registry's version-immutability constraint; it cannot be worked around by editing a
remote URL. The Publisher prepares media objects from the same `package_entries` it packaged,
reusing the logo's `icon_store`, credentials, bucket and prefix. It deduplicates identical bytes at
the same version and uses this immutable object key:

```text
<object_prefix>/showcases/<plugin_name>/<plugin_version>/<sha256>.<ext>
```

`object_prefix` defaults to `plugin-marketplace/v1`, and a JPEG extension is normalised to `.jpg`.
The current deployment's `icon_object_prefix` is still layered in front of the real OSS key; a
public URL uses the existing `icon_base_url` plus the object key and does not layer the physical
prefix again. A media URL must use HTTPS and is at most 2048 UTF-8 bytes.

Every regional request is validated first; only after all packages, logos and showcases for a
region have uploaded successfully does that region's single catalog publication run. A media upload
failure in one region does not switch that region's catalog, and other regions still proceed
independently; uploaded immutable objects are not deleted. The `source_commit`, `plugin_count` and
`unchanged` fields of `PublishPluginCatalogResp` are unchanged.

`--dry-run` uploads nothing: `catalog-request.json` gains `showcase_config`, in which `media.type`
is IMAGE=1 or VIDEO=2, `path`/`posterPath` become the formal `url`/`poster_url`, and
`schemaVersion` is removed. `objects.json` also lists the media files, content types, hashes,
physical keys and each region's public URL; the `showcases/` directory holds the raw uploaded bytes.
A plugin without a configuration gains no such field, so old publish requests stay compatible.

Merge the IDL merge request !13497 and wait for rpc_gen, complete the field transport and version
storage in the server, biz and Relay, and only then publish a plugin version carrying a showcase in
the test environment. Going live still follows the README's regional, test/production and approval
process; upgrading the Publisher alone is not evidence that the consumption path works.

## Validation

```bash
.venv/bin/python -m unittest tests.test_showcases tests.test_publisher -v
.venv/bin/python tools/validate_marketplace.py
.venv/bin/python tools/publish_marketplace.py --dry-run --source-commit <full commit hash> --output-dir dist/publisher-catalog
```

`tests/fixtures/showcase-media/` holds locally generated 16×16 solid-colour synthetic media, used
only for format and codec tests. `h264-aac.mp4` is a valid sample, while `mpeg4.mp4` and
`h264-mp3.mp4` are rejected samples; none of them enter the official catalog. Format validation is
no substitute for an editorial review of the real media, a browser preview, CDN Range/CORS
behaviour, or end-to-end acceptance.

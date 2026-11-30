# Lesson illustrations rejected by Google (400)

- Fix timestamp: 2026-11-30 22:01:57 UTC (+0000)
- Base commit: 67a21e1252e537828c7bc15284bea33a8549893e

## Symptom

Every lesson with generated illustrations stopped at the first one with
`Google rejected the image request (400).`

## Confirmed root cause

`generateImage` asked for `mime_type: 'image/png'`. The Interactions API only
produces JPEG. The unchanged request sent with a real key answered:

```json
{
	"error": {
		"message": "The value 'image/png' is not supported for 'response_format.mime_type'. Supported values: 'image/jpeg'.",
		"code": "invalid_request"
	}
}
```

Google's OpenAPI specification lists `image/jpeg` as the only value, while some
of its guide samples still show `image/png`. The unit tests mocked a PNG answer
and so encoded the same assumption. The response body was discarded, which
hid the reason.

## Changes

- `src/lib/server/gemini.ts`: request `image/jpeg`.
- `failure()` appends Google's message (at most 300 characters, key redacted)
  to the job error, and reports `API_KEY_INVALID`, which Google answers with
  400, as a rejected key.
- `src/lib/server/gemini.test.ts`: JPEG fixture and request assertion, the
  invalid-key response as observed, and the redacted reason.

## Verification

- Live: the same request with `image/jpeg` answered 200 with a JPEG, and
  `generateImage` read the image from that saved response.
- `pnpm check`, `pnpm test` and `pnpm build`

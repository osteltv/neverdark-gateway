# Providers

```
gateway provider presets
gateway provider add openai
gateway provider set-key openai          # key read from stdin
gateway provider test openai             # real model-listing call
gateway provider add ollama
gateway provider add cloudflare --base-url https://api.cloudflare.com/client/v4/accounts/<id>/ai/v1
gateway provider add custom --id mine --base-url http://host:port/v1
```
`--key-env VAR` reads the key from an environment variable instead of the vault.

Use models as `provider/model`. **Only Ollama has been exercised.** The other presets carry the vendors' documented base URLs and have never been called.

Notes:
- Google is reached through its OpenAI-compatible endpoint, not the native Gemini API.
- Capabilities and prices appear only when the provider's listing reports them (OpenRouter does; many do not). Set them on the Models screen or in `models` in the config.
- Cloudflare's model listing on the OpenAI-compatible path is unverified; requests work by naming the model even if discovery fails.
- Ollama serves a smaller context than the model maximum unless `num_ctx` is raised. Coding agents send large prompts: raise it (e.g. `OLLAMA_CONTEXT_LENGTH=32768`).

Adding a provider type: add a preset in `src/core/providers/presets.ts`. A new wire protocol needs a codec in `src/core/protocols/` and an entry in `server/codecs.ts` and `server/prepare.ts`.

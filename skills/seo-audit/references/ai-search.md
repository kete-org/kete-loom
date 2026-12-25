# AI search: what is documented, measured and only claimed

Read this when the question is about AI answers or AI crawlers. Checked on 2026-12-25; bot lists and reports change often, so re-open the linked page before relying on a detail.

## Which bot does what

| Bot | Purpose | robots.txt | Effect of blocking |
|---|---|---|---|
| Googlebot | Google Search, AI Overviews, AI Mode | obeys | Out of Google Search and its AI features |
| Google-Extended | Gemini training, and grounding outside Search. A robots.txt name only, never seen in logs | obeys | None on Search inclusion or ranking |
| bingbot | Bing and Copilot | obeys | Out of Bing |
| OAI-SearchBot | ChatGPT search | obeys | Not shown in ChatGPT search answers |
| GPTBot | OpenAI training | obeys | Training only; the settings are independent |
| ChatGPT-User | A page a user asked for | "may not apply" | Not used to decide what appears in search |
| Claude-SearchBot | Claude search index | obeys | Less visible in Claude's search answers |
| Claude-User | A page a user asked for | obeys | Claude can't open the page for that user |
| ClaudeBot | Anthropic training | obeys | Training only |
| PerplexityBot | Perplexity results; not for training | obeys | Out of Perplexity's index |
| Perplexity-User | A page a user asked for | "generally ignores" | robots.txt won't stop it |
| Applebot-Extended | Apple model training. A robots.txt name only | obeys | None on Apple's search results |
| CCBot | Common Crawl, a public archive others train on | documents an opt-out | Out of future archives |

Sources: [OpenAI](https://developers.openai.com/api/docs/bots), [Anthropic](https://support.claude.com/en/articles/8896518), [Perplexity](https://docs.perplexity.ai/docs/resources/perplexity-crawlers), [Google-Extended](https://developers.google.com/crawling/docs/google-extended), [Apple](https://support.apple.com/en-us/119829), [Common Crawl](https://commoncrawl.org/ccbot), [Bing](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/). OpenAI and Perplexity say a robots.txt change can take about 24 hours to be picked up.

The common mistake is blocking everything with "AI" in the name to stop training, and losing AI search with it. Ask what the owner wants, then write rules per bot:

```
# No training, but stay in AI search
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
Disallow: /
```

A named group replaces the `*` group for that bot; it does not add to it. If `*` has rules such as `Disallow: /admin`, repeat them in every named group that is still allowed in.

[Cloudflare can add its own block](https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/) above the site's file. It carries a `User-agent: *` group with `Allow: /`, which merges with the site's own `*` group. Always check the file as served, not the one in the repository.

If robots.txt itself answers 5xx or 429, [Google stops crawling](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec) at first, then falls back to its last good copy. Other 4xx answers count as "no robots.txt".

robots.txt is a request. A firewall or CDN can refuse a bot that robots.txt allows. Only server or CDN logs, or the operator's own tools, show that. Don't imitate a bot's user agent to find out: real bots are recognised by IP address, so the answer proves nothing.

## What Google says about its AI features

From [Google's guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide):

- The page must be indexed and eligible for a snippet, and the site must be included in Search generative AI features in Search Console. Check that setting when a well-indexed site never appears.
- llms.txt "will neither harm nor help" in Google Search. No special schema, no chunking, no rewriting for AI, no ideal page length.
- `nosnippet` and `max-snippet:0` also [keep the content out of AI Overviews and AI Mode](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag).
- Structured data isn't required for AI features. Keep it for the rich results it still produces.

So a missing llms.txt is never a defect. If the owner has a use for one (some developer tools read it), it is a small, optional extra.

Google runs JavaScript, but [not all bots do](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics), so content that matters belongs in the HTML the server sends.

## Measuring it

Use the first source that exists:

1. **Search Console, generative AI performance report**: clicks, impressions and CTR in AI Overviews and AI Mode by page, country, device and date ([help](https://support.google.com/webmasters/answer/16984139)). Doesn't cover the Gemini app.
2. **Bing Webmaster Tools, AI Performance** (preview): citations in Copilot and Bing's AI answers, cited pages, and a sample of the queries used ([announcement](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/)). Microsoft says it doesn't show ranking or authority.
3. **Server logs**: visits by the bots above, checked against each operator's published IP list. A visit is not a citation.
4. **Analytics**: visits referred by AI assistants. Many arrive without a referrer, so this is a minimum.
5. **Asked questions**, for engines with no report:
   - Agree 10 to 20 questions real customers ask. Most should not contain the brand's name; a question that names the brand tells you little.
   - The user, or a tool they are allowed to use, asks each one several times in a fresh session with no memory. Don't automate a site whose terms forbid it.
   - Save one line per answer: `{"engine":"chatgpt","question":"...","mentioned":true,"cited":false}`. "Cited" means a link to the site.
   - `node scripts/answer-share.js now.jsonl --previous before.jsonl`. Answers vary from run to run, so a change it calls "within noise" is not a result, in either direction.
   - Keep the questions the same between rounds. Changing them makes a new baseline.

## What is only claimed

- **Adding quotes, statistics and sources.** The [GEO paper](https://arxiv.org/html/2311.09735v3) measured gains in the share of an answer given to a source, mostly on its own engine built on gpt-3.5-turbo with five Google results. Effects differed by topic, and adding sources *lowered* visibility for the top-ranked site. Keyword stuffing didn't help. Good writing advice; not a forecast.
- **Ideal passage length** (such as 134 to 167 words). Not in that paper, and Google says there is no ideal length.
- **Brand mentions and YouTube.** [Ahrefs](https://ahrefs.com/blog/ai-brand-visibility-correlations) found a correlation with AI visibility and says itself that this isn't causation. Well-known brands have both.
- **"Percent of citations come from Reddit or Wikipedia."** Snapshots of one set of questions at one time. Never a reason to seed threads or create a Wikipedia article for a client; both break those sites' rules, and Google says seeking inauthentic mentions isn't as helpful as it might seem.
- **FAQ, speakable or sameAs markup "for AI".** No operator documents an effect.

Label these "believed to help" if you mention them, and never rank them above something documented.

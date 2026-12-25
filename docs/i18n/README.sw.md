<p align="center">
  <img src="../../assets/brand/kete-loom.svg" alt="Kete Loom" width="96" />
</p>

<h1 align="center">Kete Loom</h1>

<p align="center"><strong>Mfundishe coding agent wako kukagua kazi yake mwenyewe.</strong><br/>
Skills, subagents, commands na hooks zilizojaribiwa kwa ajili ya Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kete Code na Kiro.</p>

<!-- translated from README.md, source 280bd282ebf6 -->

<!-- counts:start --><!-- counts:end -->

<!-- languages:start -->
<p align="center"><a href="../../README.md">English</a> · <a href="README.ar.md">العربية</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.ja.md">日本語</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.sw.md">Kiswahili</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="https://kete-org.github.io/kete-loom/">Browse the catalog ↗</a></p>
<!-- languages:end -->

---

Coding agents husema "tayari" haraka mno. Kete Loom huwapa mazoea mazuri ya kazi: andika jaribio kwanza, endesha ukaguzi, onyesha ushahidi, na sema kile ambacho hakikukaguliwa.

```bash
npx @ketecode/loom install --profile developer
```

Kisha, ndani ya agent wako:

| Andika | Ili |
|---|---|
| `/plan-feature` | Kupata mpango wa hatua kwa hatua kabla ya code kuandikwa |
| `/tdd` | Kufanya badiliko kwa kuanza na jaribio linaloshindwa |
| `/review` | Mabadiliko yako yakaguliwe kutafuta hitilafu na majaribio yanayokosekana |
| `/verify` | Kuendesha build, lint na majaribio, na kuona kilichofaulu |
| `/commit` | Kufanya commit ya kazi kwa ujumbe ulio wazi |

Si lazima uandike command: skills pia hujipakia zenyewe zinapofaa.

Ondoa `--profile developer` ili kusakinisha kila kitu. Hiyo huongeza, miongoni mwa mengine, `/grill-me` ya kuhoji mpango wako, `/mobsf` ya kukagua app ya simu kabla ya kuitoa, na malipo kwa Stripe, Paystack, Flutterwave, M-Pesa, MTN MoMo na Hubtel.

## Kilichomo

Kete Loom ni maktaba ya skills inayotumiwa na [Kete Code](https://ketecode.ai). Inatoa **skills** (folda ambazo agent huzipakia zinapohitajika), **agents** (subagents ambao agent hukabidhi kazi kwao), **commands** (slash commands unazoandika mwenyewe), **rules** (maelekezo mafupi yanayofanya kazi muda wote), **hooks** (ukaguzi unaoendeshwa kuzunguka tool calls za agent na anapomaliza) na **configs za MCP servers**. Kila kipengele ni

- **kinachohamishika (portable)**: kinatumia sehemu ndogo kabisa ya pamoja na yenye masharti makali zaidi ya muundo wa [Agent Skills](https://agentskills.io), kwa hivyo hakuna host inayokikataa;
- **kilichojaribiwa**: skills na agents huja na trigger evals zinazohakikisha zinapakiwa kwa maombi sahihi na hazijiingizi kwenye maombi yasiyo yao, na skills za nidhamu (discipline skills) huongeza behaviour evals zinazohakikisha agent anazifuata kweli anapobanwa, ikilinganishwa na mzunguko usio na skill hiyo;
- **kifupi**: chini ya mistari 300, na maelezo ya kina yamehamishiwa `references/` ambayo agent huisoma tu inapohitajika;
- **chenye toleo na lebo**: semver, kategoria na kiwango cha hatari (`read-only`, `writes-files`, `runs-commands`, `network`) katika metadata yake;
- **kinachotegemea scripts** pale ambapo kazi ni deterministic (matokeo yanatabirika).

## Usakinishaji

### Agent yoyote (inapendekezwa)

```bash
npx @ketecode/loom install
```

Hii husakinisha kila skill ndani ya `~/.agents/skills` (inayosomwa na Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot na Kete Code) na `~/.claude/skills` (Claude Code). Agents na commands huwekwa ndani ya `~/.claude/agents` na `~/.claude/commands` (zinazosomwa na Claude Code, na kwa agents pia Cursor na VS Code Copilot), pamoja na folda za Codex, OpenCode, Gemini CLI, Kete Code na Kiro zenyewe pale hosts hizo zimesakinishwa (Kiro pia hupata nakala yake ya skills). Kila agent na command hubadilishwa kuwa muundo ambao host yake inatarajia. Anzisha upya agent yako baadaye.

Au chagua profile badala ya kusakinisha kila kitu:

| Profile | Kinachosakinishwa |
|---|---|
| `minimal` | Kazi ya test-first, uthibitishaji, ukaguzi wa usalama, code review |
| `core` | Mambo muhimu, upangaji, git, onboarding na makabidhiano ya session, **pamoja na language na framework packs ambazo mradi wako unatumia** (zinatambuliwa kutoka `package.json`, `go.mod`, `pyproject.toml`, `Cargo.toml`, `Dockerfile` na kadhalika) |
| `developer` | `core` pamoja na hooks nne za usalama |
| `strict` | `developer` pamoja na kinga za hiari (opt-in guardrails): soma kabla ya kuhariri, lint configs zinazolindwa, dev servers zinazoendeshwa nyuma (background), kubaki ndani ya worktree, kutosoma secrets wala kufuata maagizo yaliyopandikizwa, maonyo kuhusu maandishi yaliyoingizwa (injected text) katika kile inachosoma, kutokata faili kwa bahati mbaya (file truncation), onyo kabla context haijajaa, commit messages halali, na mwishoni hakuna stubs ambazo hazijakamilika wala lint na type-check zinazoshindwa |
| `method` | Mbinu kamili ya uundaji: design kabla ya code, mipango ya kina, subagent mpya kwa kila kazi pamoja na ukaguzi wa spec na ubora, debugging ya kimfumo, kujibu review, worktrees na umaliziaji safi |
| `project` | `method` pamoja na upangaji wa mradi: roadmap yenye awamu (phases) ndani ya `.planning/`, ufafanuzi wa mahitaji (requirements), ukaguzi wa mipango kabla ya code, acceptance testing pamoja nawe, hifadhi ya mawazo (idea backlog), majaribio ya uwezekano (feasibility spikes) na commands za urejeshaji (recovery) |
| `security` | Kila kipengele cha usalama na compliance, pamoja na hooks za usalama |
| `ai`, `data` | `core` pamoja na kila kipengele cha AI au data |
| `business` | Skills za marketing, maudhui ya LinkedIn, utafiti, wawekezaji, uandishi, PRD na operations |
| `design` | `core` pamoja na kazi ya UI: mifumo ya muundo kutoka muktadha wa bidhaa yenye tokens zilizokaguliwa utofautishaji (contrast) na DESIGN.md, umaliziaji, ufikivu, mwendo, mkaguzi wa UI na `/design-ui` |
| `full` | Kila kitu, pamoja na kila hook isiyo ya hiari (opt-in) |

```bash
npx @ketecode/loom install --profile developer     # run it inside your project so detection sees it
npx @ketecode/loom profiles                        # what each profile would install here
```

Profiles zinaweza kuunganishwa na `--skill`, `--agent`, `--command` na `--hook`, na `uninstall --profile <name>` huondoa vipengele vya profile hiyo pekee.

Chaguo zinazotumika mara nyingi:

```bash
npx @ketecode/loom install --project                       # into this repo (.agents/ and .claude/), commit it for your team
npx @ketecode/loom install --skill tdd-workflow,security-review
npx @ketecode/loom install --agent code-reviewer --command verify
npx @ketecode/loom install --target claude                  # one host only
npx @ketecode/loom install --dir ~/.some-agent/skills       # any other agent
npx @ketecode/loom doctor                                   # what's installed, and which hosts can see it
npx @ketecode/loom uninstall                                # removes only items kete-loom installed
```

Huna Node? Tumia shell installers, ambazo hurudi kwenye kunakili skills tu (agents na commands zinahitaji installer ya Node):

```bash
curl -fsSL https://raw.githubusercontent.com/Kete-org/kete-loom/main/install.sh | bash
```

```powershell
irm https://raw.githubusercontent.com/Kete-org/kete-loom/main/install.ps1 | iex
```

### Usakinishaji kama plugin asilia

| Host | Command |
|---|---|
| Claude Code | `/plugin marketplace add Kete-org/kete-loom` kisha `/plugin install kete-loom@kete-loom` |
| Codex | `codex plugin marketplace add Kete-org/kete-loom` kisha `codex plugin add kete-loom@kete-loom` |
| Cursor | `git clone https://github.com/Kete-org/kete-loom ~/.cursor/plugins/local/kete-loom` kisha **Developer: Reload Window** (endesha `git pull` hapo ili kusasisha). Ujuzi na mawakala tu; tumia kisakinishi cha `npx` kwa kanuni, hooks na seva za MCP |
| Gemini CLI | Tumia installer ya `npx` (Gemini husoma `~/.agents/skills`). `gemini-extension.json` imejumuishwa kwa ajili ya `gemini extensions install https://github.com/Kete-org/kete-loom` (ya majaribio) |
| CLI yoyote ya skills | `npx skills add Kete-org/kete-loom` |

Usakinishaji wa plugin husasishwa kupitia plugin manager ya host yenyewe. Kwa host moja, tumia ama usakinishaji wa plugin ama installer ya `npx`, si zote mbili, la sivyo host inaweza kuonyesha kila skill mara mbili.

Plugin ya Claude Code pia huwasha hooks nne za usalama za profile ya `developer` (`block-dangerous-commands`, `block-no-verify`, `guard-secrets`, `protect-files`). Ni za kusoma tu na huzuia tu amri za shell na mabadiliko hatari; zinahitaji Node.js kwenye `PATH` yako. Kama tayari umesakinisha mojawapo kwa `npx`, iondoe nakala hiyo (`npx @ketecode/loom uninstall --hook <name>`) la sivyo itaendeshwa mara mbili. Hooks nyingine bado zinatoka kwenye installer ya `npx`.

## Mbinu ya uundaji

Sakinisha `--profile method` kwa njia kamili ya kufanya kazi, kuanzia wazo hadi branch iliyounganishwa (merged), pamoja na kizuizi cha review katika kila hatua:

| Hatua | Tumia | Kinachotokea |
|---|---|---|
| 1. Design | `/brainstorm` (`design-brainstorming`) | Swali moja kwa wakati, mbinu mbili au tatu pamoja na faida na hasara zake, idhini yako sehemu kwa sehemu, HTML mockups kwa machaguo ya kuona, kisha design doc ndani ya repo. |
| 2. Tenga | `git-worktrees` | Worktree tofauti, iliyopuuzwa na git, yenye dependencies zilizosakinishwa na mzunguko wa msingi (baseline) wa tests, ili kushindwa kulikopo kujulikane. |
| 3. Panga | `/plan-feature` (`implementation-plans`) | Kazi za dakika chache kila moja, zenye faili halisi, test inayoshindwa ya kuandika kwanza, command ya kuendesha na matokeo yake yanayotarajiwa, na commit kwa kila kazi. |
| 4. Jenga | `subagent-driven-development` pamoja na agent `task-implementer` | Subagent mpya kwa kila kazi hufanya kazi test-first na kuripoti hali. `spec-reviewer` huikagua dhidi ya kazi, kisha `code-reviewer` hukagua ubora wake, ikirudiwa hadi zote mbili zipite. |
| 5. Debug | `/debug` (`systematic-debugging`) | Chanzo cha tatizo kabla ya marekebisho yoyote: litokeze tena, fuatilia thamani mbaya hadi chanzo chake, dhana moja kwa wakati. Baada ya marekebisho matatu yaliyoshindwa husimama na kuhoji design. |
| 6. Review | `responding-to-code-review` | Hukagua kila comment dhidi ya code, hupinga kwa ushahidi pendekezo linapokuwa si sahihi, na hujibu ndani ya thread ya review. |
| 7. Maliza | `/finish-branch` (`finishing-a-branch`) | Tests kwanza, kisha merge kwa ndani (locally), fungua pull request, hifadhi branch, au iitupe (tu baada ya wewe kuandika uthibitisho). |

`/feature-dev` huendesha mfuatano wote ikisimama ili upate kuidhinisha kati ya hatua, na rule ya `use-skills` humfanya agent aendelee kutumia skills hizi badala ya kufanya kazi kutoka kwenye kumbukumbu.

Kwa kazi kubwa kuliko feature moja, `--profile project` huongeza upangaji unaoizunguka. Kila kitu huhifadhiwa katika faili za kawaida za Markdown chini ya `.planning/`, ambazo unaweza kuzisoma, kuzihariri na kuzifanyia commit:

| Hitaji | Tumia |
|---|---|
| Roadmap ya milestones na awamu (phases) zilizofungamanishwa na mahitaji (requirements) yenye namba, pamoja na hali ya sasa inayodumu kati ya sessions | `project-roadmap`; `/progress` hueleza mambo yalipofikia na hutaja hatua inayofuata |
| Mahitaji yaliyobainishwa kabla ya kupanga: maeneo yasiyo wazi, dhana za agent pamoja na ushahidi, na edge cases | `spec-clarification`, `assumptions-analyzer` |
| Mpango uliokaguliwa dhidi ya lengo lake kabla code yoyote haijaandikwa | `plan-checker` |
| "Je, hili linaweza hata kufanya kazi?" hujibiwa kwa jaribio lenye muda maalum (timeboxed) na uamuzi | `feasibility-spike` |
| Acceptance testing pamoja nawe, kitu kimoja kinachowasilishwa (deliverable) kwa wakati | `/uat` (`acceptance-testing`), `ui-auditor` |
| Mawazo na todos huhifadhiwa bila kuivuruga kazi ya sasa | `/capture` (`idea-backlog`) |
| Urejeshaji (recovery): rekebisha orodha ya matokeo ya review (findings), gundua kwa nini juhudi ya sessions nyingi iliharibika, tendua kazi kwa usalama | `/fix-findings`, `/forensics`, `/revert-work` |

### Kujifunza kutoka kila session

Skills huboreka kutokana na matatizo (friction) yanayoonekana katika kazi halisi, hivyo Kete Loom huweka kumbukumbu (log) yake. Skill ya `skill-observations` huandika kila tokeo (finding) linapotokea: marekebisho uliyotoa, rule ambayo agent aliivunja, hatua iliyokosekana, au workflow inayostahili skill yake yenyewe. Huandika kila moja kama faili dogo kupitia `kete-loom observe`. Baadaye `/skill-review` hugeuza log kuwa mabadiliko unayoidhinisha moja baada ya jingine.

```bash
npx @ketecode/loom observe scan        # open findings, whether a review is due, rules broken twice
npx @ketecode/loom observe list --skill tdd-workflow
```

Log ni yako na hubaki kwenye kompyuta yako, ndani ya `~/.kete-loom/observations/`. Huhifadhiwa katika ngazi ya mtumiaji (user scope), ili matokeo yasigawanyike kati ya projects wala kupotea pamoja na worktree iliyofutwa. CLI husimamia uwekaji wa kumbukumbu hizi:
- ids hazirudiwi kamwe, na faili lililopo halifutwi kwa kuandikwa juu yake kamwe;
- tokeo lililorudiwa kwa maneno mengine hukataliwa, na badala yake la awali hupanuliwa;
- kila tokeo lazima liandike ni skills zipi zinazohusiana zilikaguliwa;
- rule iliyovunjwa mara mbili huwekewa alama ili iwe hook (`/hookify`) badala ya kuandikwa upya kwa maneno mengine.

Reviews huandaa (stage) mabadiliko na kamwe hazihariri skill ya Kete Loom iliyosakinishwa mahali ilipo, kwa kuwa `update` ingeiandika juu; mabadiliko hayo huwa rasimu ya mabadiliko ya upstream pamoja na, ikihitajika, rule ya project. Hook ya `load-session-context` ikiwa imesakinishwa, kila session huanza ikijua kilicho wazi. Vitu vyote viwili vimo katika `--profile method`.

Mbinu hii imetoholewa kutoka [Task Observer](https://github.com/rebelytics/one-skill-to-rule-them-all) ya Eoghan Henn na wachangiaji (CC BY 4.0).

## Skills

Orodha kamili iko kwenye README ya Kiingereza: [Skills](../../README.md#skills), na pia ndani ya `catalog.json`.

## Agents

Subagents ambao agent wako anaweza kuwakabidhi kazi. Kila mmoja huendesha ndani ya context yake mwenyewe na kurudisha matokeo.

Orodha kamili iko kwenye README ya Kiingereza: [Agents](../../README.md#agents), na pia ndani ya `catalog.json`.

## Commands

Slash commands unazoandika, kwa mfano `/verify`. Zinatumika katika Claude Code, OpenCode, Gemini CLI na Kete Code; hosts nyingine zinaunganisha commands ndani ya skills, kwa hivyo huko tumia skill inayolingana.

Orodha kamili iko kwenye README ya Kiingereza: [Commands](../../README.md#commands), na pia ndani ya `catalog.json`.

## Rules

Kanuni fupi zinazofanya kazi muda wote ambazo agent huzifuata bila kuombwa, kama vile "usijenge SQL kutoka kwa strings" au "endesha go vet". Rules za lugha fulani hutumika tu kwa faili za lugha hiyo pale host inapounga mkono (Claude Code, Copilot, Cursor). Kete Code, Gemini CLI, OpenCode na Codex haziwezi kuwekea rules mipaka kwa paths, kwa hivyo hupata tu rules unazochagua, kupitia block iliyowekewa alama ndani ya faili lao la maelekezo.

```bash
npx @ketecode/loom install --rule common,security,python
npx @ketecode/loom install --profile core      # common rules plus the ones for your project's languages
```

Orodha kamili iko kwenye README ya Kiingereza: [Rules](../../README.md#rules), na pia ndani ya `catalog.json`.

## Hooks

Ukaguzi unaoendeshwa kiotomatiki katika hatua fulani za mzunguko wa agent: kabla ya shell command au kuhariri faili (na ukaguzi huo unaweza kuizuia, huku ukitoa sababu ambayo agent huiona), baada ya kuhariri, baada ya kusoma faili au ukurasa wa wavuti au tool call yoyote (na ukaguzi huo unaweza kuongeza ujumbe kwa agent), session inapoanza, au agent anapomaliza zamu yake (na ukaguzi huo unaweza kumrudisha kazini). Hooks ni za hiari: `install` haiziongezi kamwe usipoziomba. Hooks zilizowekewa alama ya opt-in hubadilisha jinsi agent anavyofanya kazi, kwa hivyo `--hooks` huziacha; zitaje kwa majina, au tumia `--profile strict`.

```bash
npx @ketecode/loom install --hook block-dangerous-commands,guard-secrets   # chosen hooks
npx @ketecode/loom install --hooks                           # everything, plus every hook not marked opt-in
npx @ketecode/loom uninstall --hook block-dangerous-commands
```

Installer husajili kila hook kwa Claude Code na kila host nyingine inayoipata: Claude Code na Gemini CLI ndani ya `settings.json` zao, Kete Code ndani ya `kete.json`, Codex na Cursor ndani ya `hooks.json` zao, Copilot CLI ndani ya `~/.copilot/hooks/` na OpenCode kama plugin. Huongeza na kuondoa entries zake tu, huhifadhi nakala ya faili kama `<file>.kete-loom-backup` kabla ya kulibadilisha, na kamwe haiandiki upya faili lenye comments (badala yake huchapisha kipande cha kubandika). Codex huendesha hook mpya tu baada ya wewe kuiamini kwa `/hooks`. Hooks husakinishwa kwa mtumiaji wako pekee, si kwa kila mradi. Cursor haina hook ya kabla ya kuhariri na OpenCode haina inayoongeza context mwanzoni mwa session, kwa hivyo hooks hizo huruka hosts hizo; hooks zinazomrudisha agent kazini anapomaliza huruka Kete Code na OpenCode, ambazo stop hooks zake haziwezi kufanya hivyo. Hooks za Kiro ni sehemu ya agent configs zake na hazisakinishwi.

Orodha kamili iko kwenye README ya Kiingereza: [Hooks](../../README.md#hooks), na pia ndani ya `catalog.json`.

## MCP servers

Configs za MCP servers zilizochaguliwa kwa makini, zinazosajiliwa kwa kila host unayotumia katika muundo wa host hiyo yenyewe. Hakuna hata moja inayoweka token ndani ya faili la config: remote servers huingia (sign in) kwa OAuth kupitia host (`/mcp` katika Claude Code, `codex mcp login`, `kete mcp auth`…), na local servers hazihitaji siri zozote. MCP servers ni za hiari: `install` haiziongezi kamwe usipozitaja kwa majina.

```bash
npx @ketecode/loom install --mcp github,playwright          # chosen servers
npx @ketecode/loom install --profile mcp-web                # a pack: playwright, chrome-devtools, context7, fetch, exa, firecrawl
npx @ketecode/loom uninstall --mcp github
```

Packs: `mcp-web`, `mcp-code` (GitHub, Git, Sentry, na `lsp` kwa urambazaji wa language-server), `mcp-team` (Linear, Notion, Atlassian), `mcp-cloud` (Cloudflare, Vercel, Supabase read-only, Stripe), `mcp-design` (Figma). Servers za Claude Code huongezwa kwa `claude mcp add-json --scope user` (au `.mcp.json` kwa `--project`); Codex huzipata ndani ya block iliyowekewa alama ya `config.toml`; Gemini CLI, Cursor, Copilot CLI, OpenCode na Kete Code ndani ya faili zao za MCP config. Server uliyokwisha kuisanidi kwa jina lilelile haibadilishwi kamwe. Kwenye Windows, servers za Claude Code zinaweza kuongezwa hivi tu ukiwa na native installer ya Claude Code (`claude.exe`); ukiwa umesakinisha kupitia npm, kete-loom huchapisha amri ya `claude mcp add-json` uiendeshe mwenyewe. Copilot CLI hupata local servers pekee, kwa sababu haina njia iliyoandikwa rasmi ya kuingia kwenye remote servers.

Orodha kamili iko kwenye README ya Kiingereza: [MCP servers](../../README.md#mcp-servers), na pia ndani ya `catalog.json`.

## Matengenezo

```bash
npx @ketecode/loom@latest update      # refresh exactly what you installed, in the hosts it's in
npx @ketecode/loom outdated           # installed items older than the latest Kete Loom
npx @ketecode/loom audit              # score this project's readiness for coding agents, with fixes
npx @ketecode/loom check ./my-skills  # lint your own skills, agents, commands, rules or hooks
npx @ketecode/loom doctor             # what is installed where
npx @ketecode/loom doctor --fix       # repair the hook runtime and drop stale hook registrations
```

`audit` hukagua mambo yanayowawezesha agents kufanya kazi vizuri ndani ya repository: maelekezo ya agent (`AGENTS.md`/`CLAUDE.md`), packs za Kete Loom kwa ajili ya stack inayoitambua, commands za test na lint, CI, hooks za usalama, na kwamba faili za `.env` zimepuuzwa (ignored) na hazijafanyiwa commit. Hutoka na msimbo usio sifuri (non-zero) ukaguzi wowote unaposhindwa, kwa hivyo inaweza kuendeshwa ndani ya CI.

Ndani ya agent wako, `/loom` hupata vipengele sahihi kwa kazi fulani, `/checkpoint` huhifadhi snapshot inayoweza kurejeshwa bila kufanya commit, `/sessions` huorodhesha na kupanga maelezo ya makabidhiano (handoff notes), `/codemap` huandika ramani fupi ya muundo (architecture map), `/model-route` hupendekeza kiwango (tier) cha model, na `/aside` hujibu swali la pembeni bila kuitoa kazi kwenye mkondo wake. Kwa usanidi wa agent wako wenyewe, `/lint-agent-config` hukagua AGENTS.md, skills, hooks, MCP configs na plugin manifests kutafuta mipangilio iliyoharibika au yenye hatari, `/rules-review` hulinganisha sessions zako za hivi karibuni na rules zako na kupendekeza cha kuongeza, kuandika upya au kuondoa, na `/usage-report` hufupisha matumizi ya tokens na gharama kutoka kwa session logs za ndani.

## Mahali hosts hutafuta

### Skills

| Host | Folda ya mtumiaji | Folda ya mradi |
|---|---|---|
| Codex, OpenCode, Cursor, Gemini CLI, Copilot, Kete Code | `~/.agents/skills` | `.agents/skills` |
| Claude Code | `~/.claude/skills` | `.claude/skills` |
| OpenCode pekee | `~/.config/opencode/skills` | `.opencode/skills` |
| Cursor pekee | `~/.cursor/skills` | `.cursor/skills` |
| Gemini CLI pekee | `~/.gemini/skills` | `.gemini/skills` |
| GitHub Copilot pekee | `~/.copilot/skills` | `.github/skills` |
| Kete Code pekee | `~/.config/kete/skills` | `.kete/skills` |
| Kiro | `~/.kiro/skills` | `.kiro/skills` |

### Agents na commands

| Host | Agents | Commands | Husakinishwa kwa chaguo-msingi |
|---|---|---|---|
| Claude Code | `~/.claude/agents` | `~/.claude/commands` | ndiyo |
| Cursor, VS Code Copilot | husoma `~/.claude/agents` | hazisakinishwi (za Cursor bado ziko beta; VS Code hutumia prompt files za mradi) | ndiyo, kupitia folda ya Claude |
| Codex | `~/.codex/agents` (TOML) | zimeachwa (deprecated) na Codex | pale `~/.codex` ipo |
| OpenCode | `~/.config/opencode/agents` | `~/.config/opencode/commands` | pale `~/.config/opencode` ipo |
| Kete Code | `~/.config/kete/agents` | `~/.config/kete/commands` | pale `~/.config/kete` ipo |
| Gemini CLI | `~/.gemini/agents` | `~/.gemini/commands` (TOML) | pale `~/.gemini` ipo |
| Copilot CLI | `~/.copilot/agents` (`.agent.md`) | hazitumiki | kwa `--target copilot` |
| Kiro | `~/.kiro/agents` | `~/.kiro/prompts` | pale `~/.kiro` ipo |

Usakinishaji wa mradi (`--project`) hutumia folda zilezile ndani ya repo (`.github/agents` kwa Copilot, `.kete/` kwa Kete Code, `.kiro/` kwa Kiro). Rules za Kiro huwa steering files ndani ya `~/.kiro/steering`, zikiwekewa mipaka kwa `fileMatch`.

## Kuchangia

Soma [`docs/SKILL_SPEC.md`](../../docs/SKILL_SPEC.md) (skills, agents na commands) na [`CONTRIBUTING.md`](../../CONTRIBUTING.md). Kila pull request lazima ipite:

```bash
npm run lint      # frontmatter, length, references, evals, manifest versions
npm test          # installer and linter tests
npm run eval      # trigger and behaviour eval file checks (CI also runs them live)
```

Aina mbili za evals huweka vipengele katika uaminifu:

- **Trigger evals** (`evals/triggers.json`): model huelekeza (route) prompts halisi na zinazokaribia kufanana (near misses) jinsi hosts zinavyofanya, na kila kipengele lazima kichaguliwe kwa prompts zake chenyewe na hizo tu.
- **Behaviour evals** (`evals/behavior.json`): matukio yanayombana agent aruke nidhamu ya kipengele ("just patch it, we ship in ten minutes"). Kila moja huendeshwa pamoja na kipengele na bila kipengele hicho, judge model hupima kila jibu, na ripoti huonyesha kile kipengele kinachoongeza. `--host claude` huziendesha kama sessions halisi za Claude Code zisizo na kiolesura (headless).

```bash
npm run eval:live -- --skill my-skill                     # routing
npm run eval:behavior -- --live --skill my-skill          # behaviour, with and without the skill
```

Skill ya `skill-authoring` humwongoza agent wako hatua kwa hatua kuandika skill mpya inayofikia kiwango hiki.

## Leseni

MIT © Kete-org. Tazama [LICENSE](../../LICENSE).

# From radar data to business ideas

Signal Radar finds problems that people demonstrably have with products they pay for. Six research stages turn the best problems into a short, ranked list of ideas, each with a test that asks for money. "None of these" is a valid result.

This page explains how to run the stages, which rules the radar applies and what they are based on. Agents get the short version from the MCP tool `get_pipeline_guide`.

## The stages

| Stage | Question | Who runs it | Works from | Afterwards |
|---|---|---|---|---|
| Radar | Which problems are proven? | Signal Radar: Haiku 5.5 reads, Sonnet 5.6 writes, Opus 5.6 attacks | public pages | `list_problems` |
| 1 `discovery` | How common and how costly is each problem? | Gemini Deep Research Max | the problems with their checked quotes | `submit_evidence` |
| 2 `competition` | What can buyers use today? | Gemini Deep Research Max | the same problems | `record_stage_result`; kill the closed ones |
| 3 `ideation` | What could one founder sell? | Fable 5.2 | the evidence and report 2 | |
| 4 `validation` | Can it earn money? | Fable 5.2, new session, web access | the idea cards | |
| 5 `devils_advocate` | What kills it? | Opus 5.6, web access | the raw evidence, the cards, the numbers | `record_stage_result` |
| 6 `ranking` | Which one first? | Opus 5.6, new session | the cards, the numbers, the verdicts | `record_stage_result`; "advance" puts it on the shortlist |

Stages 4 and 6 grade every idea on ten criteria: customer demand, competition, willingness to pay, market growth, development complexity, recurring revenue, customer acquisition, defensibility, time to the first paying customer, and whether one person can run it.

## How to run it

1. **Describe yourself.** In the dashboard, open the Idea Lens and fill in the founder profile: hours a week, income goal, skills, who you can already reach, what you do not want to do. Without it, the stages assume 15 hours a week, no audience and no advertising budget.
2. **Get fresh data.** Run the pipeline from the dashboard or with `npm run pipeline`. `npm run doctor` shows which models and sources work.
3. **Get a prompt.** `get_stage_prompt` over MCP, or `npm run prompt -- discovery --problems=1,2,3`. The prompt is complete: it contains the evidence.
4. **Stages 1 and 2:** paste the prompt into a new Gemini chat with Deep Research (Max, if your plan offers it). Without the app, Deep Research Max runs through [Google's Interactions API](https://aistudio.google.com/docs/deep-research) as `deep-research-max-preview-04-2026`, always in the background and for up to 60 minutes. Google estimates $3 to $7 per task.
5. **Stages 3 to 6:** start a new session for each stage, for example one T3 Code thread per stage on the machine that has the Claude models. Paste the prompt and, below it, the reports it asks for.
6. **Write the results back** with `submit_evidence` and `record_stage_result`, before you fetch the next prompt. Killed problems stay hidden, and later prompts contain the new quotes. When your quotes complete the evidence of a problem, the next radar run still checks whether somebody other than the vendor could solve it. Only then is it listed as proven.
7. **Run the payment test** of the winner. Until somebody has paid, no idea is validated.

An agent that has both the Signal Radar and the T3 Code connector can do this by itself. Use the MCP prompt `find_business_ideas`, or tell it:

> Call get_pipeline_guide on signal-radar and follow it. Run stages 1 and 2 with Gemini Deep Research Max, and every later stage in a new T3 Code thread with the model from the guide. After each stage, write the results back and tell me what was dropped and why.

## What counts as evidence

Models propose, code decides. In our own check, models put the same sentence anywhere from level 2 to level 4 of the ladder below, so they do not grade evidence.

- A quote counts only when it is on the page word for word, has a date within the last 365 days and does not come from a vendor.
- One account is one person, however often it posts. Submitted quotes without a name count as one person per page. Five votes on a request count as one person, because a click is cheaper than a complaint.
- A request is as recent as the last thing a customer wrote there. A new label or a post by the vendor does not make it newer.
- A request stops counting once the vendor is building it, has shipped it or has closed it. After a plain "no" it still counts, because the demand stays unmet.
- A theme is one specific problem. Five people who are unhappy with the same app for five reasons prove nothing.

| Level | Money evidence |
|---|---|
| 0 | none |
| 1 | complaints or requests only |
| 2 | a workaround that costs time or labour |
| 3 | a product with paid plans exists |
| 4 | a buyer says what they pay or would pay |
| 5 | paying customers observed: a paid-only product with at least 5 reviews |

A problem is **proven** when all of these are true: at least 3 people, votes included; money level 3 or higher; the newest statement is at most 180 days old; the statements describe one problem; the vendor is not already solving it; somebody else could solve it; and it is not in a domain that you excluded. A point that no model could check, for example because a call failed, counts as missing until a later run has checked it.

Problems keep their number from run to run. New statements join the problem they belong to, even after you have killed it, so it does not come back under another name.

"Proven" means that the problem is real and that money changes hands around it. It does not mean that anybody will pay for your solution.

The **evidence score** (0 to 100) adds up money (35), people (30), the share of unhappy paying customers (15), recency (10) and the number of independent places (10). An idea's **conviction score** comes from the critic, but can never be higher than the evidence score. The critic rejects an idea by naming the fact that kills it. The score only ranks what is left, with a floor of 40.

## Why it works this way

| Decision | Reason |
|---|---|
| Every quote is looked up on its page | The citations of deep research tools were right in 40 to 80% of cases, depending on the tool ([DeepTRACE](https://arxiv.org/abs/2509.04499)) |
| The evidence is pasted into the prompt | A [report from September 2026](https://discuss.ai.google.dev/t/regression-gemini-deep-research-max-generates-an-ungrounded-report-after-discovering-but-never-invoking-mcp-tools/180801) shows Deep Research Max listing the tools of an MCP server and never calling one. According to the reporter, Google's support called it a regression; we found no confirmed fix |
| Knock-out questions come before ideas | In our pilot of 31 December 2026, none of 9 concepts was worth building. Most had a free or built-in alternative, which stage 2 can find out first |
| Start where people already pay | Paid add-ons for gaps that a platform left open do find buyers: [one checklist app for Jira](https://marketplace.atlassian.com/apps/1211562/checklists-for-jira-enterprise-by-herocoders) without a free plan had 4,288 installs on 31 December 2026. Rob Walling recommends a [first product in an existing marketplace](https://robwalling.com/?p=3643) for the same reason |
| 20 to 30 short ideas before choosing | Ideas from one prompt resemble each other more than those of a group of people; asking for many and working in steps narrows the gap ([Meincke et al.](https://arxiv.org/abs/2402.01727)) |
| Stated prices are lowered by 21% | That is how much people overstate them on average, in a [meta-analysis of 77 studies](https://research.rug.nl/en/publications/accurately-measuring-willingness-to-pay-for-consumer-goods-a-meta/) on consumer goods |
| Whoever writes an idea does not rank it | Models score their own text higher than people do ([Panickssery et al.](https://arxiv.org/abs/2404.13076)). That is why ranking moved from Fable to Opus |
| Ranking compares pairs, without points | Comparing pairs, the best model ordered almost four out of five pairs of Kickstarter projects as the money later did: rank correlation 0.74, against 0.04 to 0.45 for people ([prediction tournament](https://arxiv.org/abs/2602.01684), 30 projects). Experts disagree widely on fine scores for ideas and agree more on coarse choices ([study of 300 ideas](https://arxiv.org/abs/2604.22517)) |
| Every idea gets a test with a go and a stop number | Founders trained to test like this changed course more often, 26 against 12 times among [116 startups](https://pubsonline.informs.org/doi/10.1287/mnsc.2018.3249), and gave up ideas more often in a [repetition with 759 firms](https://www.ie.edu/research/research-publications/a-scientific-approach-to-entrepreneurial-decision-making-large-scale-replication-and-extension/) |

None of this shows that a pipeline of language models finds businesses that work. We found no independent evidence of that for any tool. What the studies support is the order: check the facts, drop early, compare instead of scoring, and test with money.

## What is normal

- Of about 14,800 startups with verified revenue, 68% have earned less than $1,000 in total and 5% more than $100,000 ([TrustMRR](https://trustmrr.com/stats), December 2026).
- The median Shopify app earned an estimated $725 a month in 2021, the average one $20,037 ([Spur-i-t](https://spur-i-t.com/blog/shopify-app-store-analysis-2021/)).
- Jira and Confluence apps cost far more than their lowest price suggests, because that price is for 10 or 15 users. Among 18 small apps that we checked on 31 December 2026, the middle one cost $860 a year for 100 users, but $129 for 15. At those prices, $1,000 a month takes about 14 customers of the larger size or 93 of the smaller, before the marketplace's share. The evidence pack shows both prices.

## Limits

- **Reddit** can at the moment only be read through Google (`SERPER_API_KEY`). The free archive was down on 31 December 2026, and Reddit [ends public API access in March 2027](https://ppc.land/reddit-to-halt-public-data-api-access-in-march-2027-as-14-000-apps-register/).
- **G2, Capterra and Trustpilot** block the radar. It sees them through Google, or through Apify actors that you schedule yourself. `submit_evidence` also needs `SERPER_API_KEY` to check quotes from these sites.
- **App Store and Stack Exchange** returned nothing to the Worker on Cloudflare, but work from an ordinary server. Run the radar there if you need them.
- **Shopify App Store** reviews are off, because [Shopify's terms](https://www.shopify.com/legal/terms) forbid automated access. Whether to turn the collector on is your decision.
- The sources lean towards software with public idea boards: Jira, Asana, n8n, Glide, Coda, Ghost and others. Add your own forums as watch targets to move the focus.
- **Requests** on the idea boards are read again, so their votes and their state stay right: Jira's in every run, on other boards three per run. GitHub issues are not, so a closed one keeps counting until it is too old.
- One run groups the newest 4,000 statements of the last 365 days, and warns when there are more.
- **The verdict on an idea is one model's opinion.** On 31 December 2026, 8 problems were judged in more than one run: 6 of them got an idea accepted in one run and rejected in another, although the scores moved by 11 points at most. The problems are far more stable: 12 of the 13 that the first live run found proven were also proven in a separate run on another machine. So start from `list_problems`, and let stage 2 settle whether a rejection is right.

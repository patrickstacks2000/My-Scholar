import { buildCatalogCourse } from './catalogBuilder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const CATALOG_PART_1: ShortCourse[] = [
  // MCOO1: FIN-101
  buildCatalogCourse({
    index: 1,
    courseNumber: 'MCOO1',
    trackCode: 'FIN-101',
    title: 'Excel Foundations & Formulas',
    category: 'Economics & Finance',
    difficulty: 'foundation',
    durationWeeks: 2,
    priceZmw: 45,
    assessmentPlan: '3 quizzes + 1 final (75% 1 attempt)',
    summary:
      'Build reliable spreadsheet models with clean cell references, logical formulas, lookup functions, and summary PivotTables for finance and operations reporting.',
    modules: [
      {
        title: 'Structured Workbooks & Cell Referencing',
        week: 1,
        content:
          'Separate raw inputs, calculations, and executive outputs onto distinct tabs so auditors can trace every number.\n\nUse relative references (`B2*C2`) when copying down rows, and anchor tax rates or exchange rates with absolute references (`$B$1`). Mixed references (`$A4*B$1`) let you fill entire sensitivity grids from a single formula.\n\nFormat raw inputs in blue font, same-sheet formulas in black, and cross-sheet links in green. Convert raw transaction lists into Excel Tables (`Ctrl+T`) so ranges expand automatically when new rows arrive.',
        keyTakeaways:
          'Keep inputs, calculations, and outputs separated. Use `$` locks deliberately and wrap raw data in structured Tables to prevent broken range references.',
        quizPrompt: 'When projecting unit revenue across 12 columns using a single VAT rate in cell B1, what reference prevents shifting?',
        quizRubric: 'Use `$B$1` (absolute reference) so both column and row stay fixed when filled right or down.',
        quizQuestions: [
          {
            prompt: 'Which cell reference keeps column B and row 1 fixed when dragged across a sheet?',
            options: ['B1', '$B1', 'B$1', '$B$1'],
            correct: 3,
            explanation: 'Prefixing both column and row with `$` locks the cell completely during copy/fill.',
          },
          {
            prompt: 'Why should raw assumptions live on a dedicated Inputs block or sheet?',
            options: [
              'Excel disables math on mixed sheets',
              'It makes audits and scenario updates safe without breaking formulas',
              'Formulas calculate 10x faster only on separate tabs',
              'Charts cannot read cells on the same sheet',
            ],
            correct: 1,
            explanation: 'Centralized assumptions prevent hard-coded constants hidden inside dozens of formulas.',
          },
          {
            type: 'true_false',
            prompt: 'Excel Tables automatically expand formula ranges when new records are appended below the last row.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Structured table references dynamically include newly appended rows.',
          },
        ],
      },
      {
        title: 'Core Financial, Logical & Aggregation Formulas',
        week: 1,
        content:
          'Master conditional aggregation with `SUMIFS`, `COUNTIFS`, and `AVERAGEIFS` instead of manual filtering. Syntax rule: in `SUMIFS(sum_range, criteria_range1, criteria1)`, the sum range always comes first.\n\nHandle business rules with `IF`, `AND`, `OR`, and `IFS`. Wrap division or lookups in `IFERROR(expr, 0)` only when zero is truly the right fallback—never hide genuine data corruption.\n\nUse `NPV`, `IRR`, and `PMT` carefully: convert annual rates to monthly (`rate/12`) and years to months (`years*12`) so cash-flow periodicity matches.',
        keyTakeaways:
          'Always align rate and period units inside financial functions. Prefer `SUMIFS`/`COUNTIFS` for dynamic reporting totals.',
        quizPrompt: 'Calculate monthly payment inputs for a 3-year loan at 18% annual interest compounded monthly.',
        quizRubric: 'Use `rate = 0.18/12` (1.5% monthly) and `nper = 3*12` (36 months) inside `PMT(rate, nper, -pv)`.',
        quizQuestions: [
          {
            prompt: 'In `SUMIFS`, which argument comes first?',
            options: ['criteria_range1', 'criteria1', 'sum_range', 'sheet_name'],
            correct: 2,
            explanation: '`SUMIFS` places `sum_range` first, unlike legacy `SUMIF` where it appears last.',
          },
          {
            prompt: 'For a 5-year loan billed monthly at 12% nominal annual rate, what are `rate` and `nper` in `PMT`?',
            options: ['12% and 5', '1% and 60', '12% and 60', '1% and 5'],
            correct: 1,
            explanation: 'Divide annual rate by 12 (`1%`) and multiply years by 12 (`60` monthly periods).',
          },
          {
            type: 'true_false',
            prompt: 'Wrapping every formula blindly in `IFERROR(..., 0)` is recommended best practice in financial models.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Blanket `IFERROR` masks real formula errors like `#REF!` or misaligned lookups.',
          },
        ],
      },
      {
        title: 'Lookups, Data Cleaning & PivotTable Summaries',
        week: 2,
        content:
          'Replace brittle `VLOOKUP` column numbers with `INDEX/MATCH` or `XLOOKUP(key, lookup_array, return_array, "Not found")`. Always request exact match unless querying sorted tax-bracket tiers.\n\nClean CSV exports before aggregating: use `TRIM` to strip trailing spaces, `CLEAN` for non-printing characters, `VALUE` to convert text numbers, and `TEXTSPLIT` or Text-to-Columns to parse delimited codes.\n\nBuild PivotTables from clean tabular data (one header row, zero merged cells, zero blank rows). Add calculated fields for margins (`Profit/Revenue`) and apply slicers for interactive review.',
        keyTakeaways:
          'Exact-match `XLOOKUP` or `INDEX/MATCH` survives inserted columns. Clean whitespace and text-formatted numbers before running PivotTables.',
        quizPrompt: 'Name two reasons `SUMIFS` returns zero even though matching text labels appear visible.',
        quizRubric: 'Trailing spaces (fix with `TRIM`), non-breaking spaces/case mismatch, or numbers stored as text.',
        quizQuestions: [
          {
            prompt: 'Why is `INDEX/MATCH` or `XLOOKUP` safer than `VLOOKUP(..., 4, FALSE)`?',
            options: [
              'It ignores uppercase text automatically',
              'Inserting a column in the table will not silently return the wrong column',
              'It rounds currency values to two decimals',
              'It works only on sorted data',
            ],
            correct: 1,
            explanation: 'Hard-coded column index numbers break when columns are inserted or reordered.',
          },
          {
            prompt: 'Which function removes leading and trailing extra spaces from imported text keys?',
            options: ['ROUND', 'TRIM', 'CONCAT', 'LEFT'],
            correct: 1,
            explanation: '`TRIM` strips leading, trailing, and duplicated internal spaces.',
          },
          {
            prompt: 'What table flaw most commonly breaks PivotTable column grouping?',
            options: [
              'Using bold header text',
              'Merged cells or blank rows inside the source dataset',
              'Having more than 100 rows',
              'Saving the workbook as `.xlsx`',
            ],
            correct: 1,
            explanation: 'PivotTables require flat tabular data with one header row and no merged cells.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'A model calculates `=B5*(1+$C$2)` in cell D5. If copied to E6, what does the formula become?',
        options: ['=C6*(1+$C$2)', '=C6*(1+$D$3)', '=B6*(1+$C$2)', '=B5*(1+$C$3)'],
        correct: 0,
        explanation: 'Relative `B5` shifts one column right and one row down to `C6`; absolute `$C$2` stays locked.',
        points: 2,
      },
      {
        prompt: 'Which formula sums column `D` only where region `B` equals "North" and status `C` equals "Paid"?',
        options: [
          '=SUMIF(D:D, B:B, "North", C:C, "Paid")',
          '=SUMIFS(D:D, B:B, "North", C:C, "Paid")',
          '=SUMIFS(B:B, "North", C:C, "Paid", D:D)',
          '=COUNTIFS(D:D, B:B, "North")',
        ],
        correct: 1,
        explanation: '`SUMIFS` takes `sum_range` first followed by range/criteria pairs.',
        points: 2,
      },
      {
        prompt: 'What happens if you use `NPV(0.10, B2:B6)` when cell `B2` contains Year 0 initial outlay `-1000`?',
        options: [
          'It correctly excludes Year 0 from discounting',
          'It wrongly discounts Year 0 by one period; add `B2` outside `NPV` instead',
          'It returns `#VALUE!` for negative numbers',
          'It computes IRR automatically',
        ],
        correct: 1,
        explanation: 'Excel `NPV` assumes the first value occurs at the end of Period 1, so Year 0 must be added outside.',
        points: 2,
      },
      {
        prompt: 'Which lookup function handles left-hand return columns natively with exact match as its default?',
        options: ['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'SUMPRODUCT'],
        correct: 2,
        explanation: '`XLOOKUP` defaults to exact match and can return values to the left or right of the lookup column.',
        points: 2,
      },
      {
        prompt: 'A CSV export stores invoices as `" 4500 "` so `SUM` ignores them. Which sequence fixes them cleanly?',
        options: [
          'Change cell alignment to right',
          'Apply `VALUE(TRIM(A2))` (or clean and paste values)',
          'Use `COUNT(A2)` instead of `SUM`',
          'Wrap the range in `PROPER`',
        ],
        correct: 1,
        explanation: 'Alignment only changes display; `TRIM` and `VALUE` convert whitespace-padded text into numeric values.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Adding a new column in a PivotTable to compute `SUM(Profit)/SUM(Revenue)` prevents the error of averaging individual row percentages.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Weighted ratio margins must divide aggregated numerator by aggregated denominator.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Using `MATCH(..., 0)` requests an approximate match on unsorted data.',
        options: ['True', 'False'],
        correct: false,
        explanation: '`0` specifies exact match in `MATCH`.',
        points: 1,
      },
    ],
  }),

  // MCOO2: COM-102
  buildCatalogCourse({
    index: 2,
    courseNumber: 'MCOO2',
    trackCode: 'COM-102',
    title: 'Business Writing & Executive Briefs',
    category: 'Research & Writing',
    difficulty: 'foundation',
    durationWeeks: 2,
    priceZmw: 45,
    assessmentPlan: '3 quizzes + 1 final (75% 1 attempt)',
    summary:
      'Write concise decision memos, executive briefs, and stakeholder emails using bottom-line-up-front structure, active verbs, and scannable evidence.',
    modules: [
      {
        title: 'Pyramid Principle & Bottom-Line-Up-Front (BLUF)',
        week: 1,
        content:
          'Executives scan documents in under 30 seconds looking for the decision, cost, risk, and deadline. Open every memo with the recommendation before explaining how you arrived there.\n\nUse the SCQA frame (Situation, Complication, Question, Answer) to establish urgency in two sentences, followed by 3 mutually exclusive, collectively exhaustive (MECE) supporting points.\n\nReplace vague headings like "Background" or "Discussion" with takeaway action titles such as "Centralizing vendor billing cuts invoice cycle time by 6 days."',
        keyTakeaways:
          'Lead with the recommendation (BLUF). Group evidence into MECE pillars and write declarative action titles.',
        quizPrompt: 'Rewrite the passive subject line "Update regarding printer contract" into a decision-ready subject.',
        quizRubric: 'Include action, topic, impact, and deadline—e.g., "Decision Needed by Friday: Renew Managed Print Contract to Save ZMW 18k/yr".',
        quizQuestions: [
          {
            prompt: 'What belongs in the opening paragraph of an executive brief?',
            options: [
              'A chronological diary of every meeting held',
              'The core recommendation, key rationale, and requested decision',
              'An appendix of raw survey comments',
              'Definitions of basic industry terms',
            ],
            correct: 1,
            explanation: 'BLUF puts the decision and rationale first so busy readers immediately grasp the takeaway.',
          },
          {
            prompt: 'In the SCQA framework, what does "C" stand for?',
            options: ['Conclusion', 'Complication', 'Compliance', 'Calendar'],
            correct: 1,
            explanation: 'Complication captures the problem, shift, or trigger requiring action.',
          },
          {
            type: 'true_false',
            prompt: 'MECE grouping means supporting points overlap heavily to emphasize key ideas.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'MECE stands for Mutually Exclusive, Collectively Exhaustive—zero overlap, zero gaps.',
          },
        ],
      },
      {
        title: 'Plain Language, Active Voice & Precision Editing',
        week: 1,
        content:
          'Cut filler phrases that inflate word count without adding meaning: replace "in order to" with "to", "due to the fact that" with "because", and "at this point in time" with "now".\n\nConvert nominalizations (verbs turned into nouns) back into active verbs. Instead of "conduct an evaluation of the pricing model," write "evaluate the pricing model." Identify the actor clearly so accountability is never hidden behind passive phrasing.\n\nKeep sentences under 22 words on average, use digits for metrics (`14%`, `ZMW 82,000`), and attach clear units and timeframes to every claim.',
        keyTakeaways:
          'Short sentences, active verbs, and quantified claims build credibility and prevent misinterpretation.',
        quizPrompt: 'Tighten: "It is recommended that an assessment of the delays be performed by operations."',
        quizRubric: 'Active concise revision: "Operations should assess the delays by Tuesday."',
        quizQuestions: [
          {
            prompt: 'Which revision eliminates nominalization and passive voice?',
            options: [
              'A review of the budget was carried out by Finance',
              'Finance performed a budget review action',
              'Finance reviewed the budget',
              'The budget had a review conducted on it',
            ],
            correct: 2,
            explanation: '"Finance reviewed the budget" names the actor clearly with an active verb.',
          },
          {
            prompt: 'Which phrase is the cleanest replacement for "due to the fact that"?',
            options: ['on account of the reason', 'because', 'in light of', 'with respect to'],
            correct: 1,
            explanation: 'One-word "because" expresses identical causation with zero clutter.',
          },
          {
            type: 'true_false',
            prompt: 'Vague qualifiers like "soon" or "significantly" should be replaced with dates and quantified metrics.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Specific dates and percentages let decision-makers verify progress objectively.',
          },
        ],
      },
      {
        title: 'One-Page Briefs, Emails & Risk Communication',
        week: 2,
        content:
          'Structure a one-page decision brief into five predictable blocks: Executive Summary (BLUF), Context & Data Snapshot, Options Evaluated (including "Do Nothing"), Recommended Option & Implementation Plan, and Risks/Mitigations.\n\nWhen presenting bad news or schedule slips, state the factual impact first, explain the root cause briefly without blaming colleagues, propose two recovery paths with trade-offs, and commit to the next checkpoint date.\n\nIn emails, place the call-to-action, owner, and deadline directly beneath the greeting—never bury requests at the bottom of a dense paragraph.',
        keyTakeaways:
          'Include a "Do Nothing" baseline in options tables. Pair every risk with a concrete owner and mitigation trigger.',
        quizPrompt: 'List three elements required in an options comparison table for executives.',
        quizRubric: 'Include Cost/Effort, Expected Impact/Benefit, Key Risk, and Timeline (including baseline/status quo).',
        quizQuestions: [
          {
            prompt: 'Why include a "Status Quo / Do Nothing" column when comparing strategic options?',
            options: [
              'It fills extra whitespace on the page',
              'It proves the cost and risk of inaction against proposed investments',
              'Executives always select the cheapest option',
              'Templates legally mandate three columns',
            ],
            correct: 1,
            explanation: 'Baseline comparison reveals whether the proposed change outperforms simply maintaining current operations.',
          },
          {
            prompt: 'How should a stakeholder email communicate a 2-week project delay?',
            options: [
              'Wait until the missed deadline passes before emailing',
              'State the delay, impact, root cause, recovery options, and next update date clearly',
              'Bury the date change inside the fourth paragraph',
              'Blame external vendors without suggesting remedies',
            ],
            correct: 1,
            explanation: 'Proactive, solution-oriented communication preserves executive trust.',
          },
          {
            prompt: 'Which element makes a risk register actionable inside a brief?',
            options: [
              'Listing "general uncertainty" as the only risk',
              'Pairing each risk with likelihood, impact, mitigation step, and owner',
              'Copying generic boilerplate risks from last year',
              'Removing all risks to sound confident',
            ],
            correct: 1,
            explanation: 'Actionable risks define who monitors the trigger and what mitigation executes.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which opening sentence best applies BLUF to a proposal for cloud backup software?',
        options: [
          'Our servers have been running since 2021 across two offices.',
          'Approve ZMW 24,000/year for automated cloud backups by May 10 to cut recovery downtime from 48 hours to 2 hours.',
          'This report compiles feedback from four vendor demos held last month.',
          'Data integrity is an important topic for growing organizations.',
        ],
        correct: 1,
        explanation: 'It immediately states the action, cost, deadline, and measurable benefit.',
        points: 2,
      },
      {
        prompt: 'Select the cleanest, most direct executive sentence:',
        options: [
          'We need to make a decision in order to finalize the allocation of funds at this point in time.',
          'At the present time, the team is undertaking a review of customer churn figures.',
          'Approve the Q3 budget by Friday so procurement can lock vendor rates.',
          'It is believed by sales staff that discounts could potentially increase conversion.',
        ],
        correct: 2,
        explanation: 'Direct imperative with clear actor, object, deadline, and rationale.',
        points: 2,
      },
      {
        prompt: 'A three-bullet summary lists: (1) Lower unit costs, (2) Higher profit margin, (3) Reduced transport fees. Why does this fail MECE?',
        options: [
          'It has too few bullets',
          'Transport fees overlap with unit costs and directly drive profit margin',
          'Margin should never appear in summaries',
          'Bullets must be sorted alphabetically',
        ],
        correct: 1,
        explanation: 'The items mix cause, sub-category, and outcome, creating logical overlap.',
        points: 2,
      },
      {
        prompt: 'Which heading conveys an analytical insight rather than just a label?',
        options: ['Q2 Revenue', 'Sales Table', 'Online Orders Drove 68% of Q2 Revenue Growth', 'Data Summary'],
        correct: 2,
        explanation: 'Action titles let readers absorb the entire story by scanning headings alone.',
        points: 2,
      },
      {
        prompt: 'Where should the specific ask, owner, and due date appear in an internal action email?',
        options: [
          'In the postscript (P.S.)',
          'In the opening two lines or a bolded Action Required block near the top',
          'Hidden inside an attached spreadsheet note',
          'Only in the meeting minutes sent later',
        ],
        correct: 1,
        explanation: 'Placing the ask near the top prevents overlooked deadlines.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Executive briefs should omit known trade-offs so the recommendation appears flawless.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Naming trade-offs and mitigations strengthens credibility and prepares leaders for downside risk.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Using concrete numbers and named owners turns vague recommendations into executable decisions.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Specificity ensures clear accountability and measurable success criteria.',
        points: 1,
      },
    ],
  }),

  // MCOO3: AI-103
  buildCatalogCourse({
    index: 3,
    courseNumber: 'MCOO3',
    trackCode: 'AI-103',
    title: 'Applied Prompt Engineering for Study',
    category: 'AI & Systems',
    difficulty: 'foundation',
    durationWeeks: 2,
    priceZmw: 50,
    assessmentPlan: '3 quizzes + 1 final (75% 1 attempt)',
    summary:
      'Design structured prompts for active recall, concept decomposition, source-grounded summaries, and critical verification without plagiarizing or accepting hallucinations.',
    modules: [
      {
        title: 'Prompt Anatomy: Role, Context, Task & Output Format',
        week: 1,
        content:
          'Weak prompts like "Explain macroeconomics" invite vague textbook filler. Strong prompts specify four components: Role (level of rigor), Context (your syllabus or source text), Task (exact cognitive operation), and Format (table, worked steps, flashcards, or rubric).\n\nSupply negative constraints to block unwanted drift—for example: "Do not invent citations; flag any claim not supported by the excerpt provided." Use explicit delimiters (`"""` or XML-style tags) to separate your instructions from pasted reading notes.\n\nSet difficulty calibrated to your goal: ask for a first-principles analogy first, followed by a formal mathematical definition and one common exam pitfall.',
        keyTakeaways:
          'Combine Role, Context, Task, Constraints, and Format. Separate pasted study text from instructions with clear delimiters.',
        quizPrompt: 'Which element is missing from: "Summarize this chapter into 5 bullets"?',
        quizRubric: 'Missing target level/audience, source text delimiters, grounding constraint, and focus criteria (e.g., exam-testable mechanisms).',
        quizQuestions: [
          {
            prompt: 'Why wrap pasted lecture notes inside `""" ... """` delimiters inside a prompt?',
            options: [
              'It encrypts the text automatically',
              'It clearly distinguishes source data from your instructions',
              'It doubles token limits',
              'It disables temperature sampling',
            ],
            correct: 1,
            explanation: 'Delimiters help the model avoid confusing instructions with quoted material.',
          },
          {
            prompt: 'Which prompt constraint reduces fabricated academic citations?',
            options: [
              'Write in an academic tone',
              'Cite only papers present in the provided text; mark unknown sources as [UNVERIFIED]',
              'Include at least 15 references',
              'Sound authoritative and confident',
            ],
            correct: 1,
            explanation: 'Explicit grounding rules and permission to mark uncertainty drastically cut fabrications.',
          },
          {
            type: 'true_false',
            prompt: 'Asking an AI model to "be accurate" eliminates factual hallucinations on specialized topics.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Accuracy requires source grounding and human verification, not generic adjectives.',
          },
        ],
      },
      {
        title: 'Few-Shot Examples, Active Recall & Stepwise Reasoning',
        week: 1,
        content:
          'Few-shot prompting gives 1–2 examples of ideal input-output pairs so the model matches your exact grading depth and formatting (e.g., Question | Model Answer | Mark Scheme Breakdown).\n\nTurn passive notes into active study sessions: ask the model to act as a Socratic tutor that asks ONE diagnostic question at a time, waits for your answer, critiques your reasoning step by step, and only then reveals the next concept.\n\nFor quantitative derivations, instruct the model to state variables, write the symbolic formula before substituting numbers, check unit consistency, and verify the result by plugging it back in.',
        keyTakeaways:
          'Few-shot examples lock output quality. Socratic one-question-at-a-time loops drive much stronger retention than reading summaries.',
        quizPrompt: 'Describe how to prevent an AI tutor from spoiling the answer while you practice problem solving.',
        quizRubric: 'Explicitly instruct: ask one question, stop and wait for my attempt, diagnose errors first, and give hints before full solutions.',
        quizQuestions: [
          {
            prompt: 'What is "few-shot prompting"?',
            options: [
              'Running the same prompt five times to pick the longest answer',
              'Including 1–3 concrete example input/output pairs inside the prompt',
              'Limiting outputs to three words',
              'Deleting conversation history after every message',
            ],
            correct: 1,
            explanation: 'Concrete examples demonstrate exact style, depth, and schema far better than abstract rules.',
          },
          {
            prompt: 'Why require symbolic formula setup before numerical substitution in math prompts?',
            options: [
              'It makes the reply look longer',
              'It exposes algebra or unit errors before arithmetic masks them',
              'Models cannot multiply numbers otherwise',
              'It disables LaTeX rendering',
            ],
            correct: 1,
            explanation: 'Separating symbolic setup from arithmetic makes logic verification straightforward.',
          },
          {
            type: 'true_false',
            prompt: 'Re-reading AI-generated summaries yields stronger exam retention than attempting AI-generated recall questions first.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Active retrieval practice consistently outperforms passive re-reading.',
          },
        ],
      },
      {
        title: 'Verification Protocols, Citation Safety & Academic Integrity',
        week: 2,
        content:
          'Treat every AI output as a draft hypothesis requiring verification against authoritative primary sources, textbooks, or legislation. Run a 3-point check on every high-stakes claim: (1) verify numbers and units independently, (2) verify cited authors/DOIs exist and say what is claimed, (3) test edge cases.\n\nWatch for sycophancy—models often agree with a student’s mistaken premise if asked "Isn’t X true?" Frame checks neutrally: "Evaluate whether X or Y is correct and list counter-evidence for both."\n\nUse AI to critique outlines, generate counterarguments, and explain difficult derivations—never submit unverified AI prose as your own original research.',
        keyTakeaways:
          'Frame questions neutrally to avoid sycophantic agreement. Verify formulas, figures, and citations against primary materials.',
        quizPrompt: 'Rewrite the leading question "Isn’t NPV always better than IRR?" into a neutral prompt.',
        quizRubric: 'Compare NPV and IRR: state conditions where they agree, scenarios where they conflict, and the decision rule for each.',
        quizQuestions: [
          {
            prompt: 'Which prompt wording minimizes sycophantic confirmation bias?',
            options: [
              'Prove that my thesis statement is right',
              'Isn’t it obvious that inflation causes unemployment?',
              'Present the strongest evidence both supporting and challenging this claim, plus conditions where each holds',
              'Agree with me concisely',
            ],
            correct: 2,
            explanation: 'Neutral two-sided framing forces balanced evaluation instead of agreeing with your bias.',
          },
          {
            prompt: 'What is the safest way to handle citations suggested by a language model?',
            options: [
              'Paste them directly into your bibliography',
              'Open and verify every author, year, DOI/title, and quoted claim in the original source',
              'Keep only citations with more than three authors',
              'Ask the model "Are you sure these are real?"',
            ],
            correct: 1,
            explanation: 'Language models can confidently validate fabricated citations; always inspect the primary source.',
          },
          {
            type: 'true_false',
            prompt: 'Pasting confidential personal records or unpublished exam papers into unapproved public tools violates data safety principles.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Sensitive personal or institutional data should never be sent to unauthorized external tools.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which prompt structure is most effective for exam preparation from your own PDF notes?',
        options: [
          'Tell me everything about economics',
          'Using ONLY the delimited notes below, generate 5 short-answer questions targeting key definitions and trade-offs. Hide answers until I reply.',
          'Write my essay on monetary policy in 1000 words with 10 citations',
          'Summarize quickly',
        ],
        correct: 1,
        explanation: 'It grounds strictly in provided material, specifies output count/type, and enforces active recall.',
        points: 2,
      },
      {
        prompt: 'Asking "Are you 100% sure that reference exists?" is weak verification because:',
        options: [
          'Models can double down on fabricated references using the same statistical patterns',
          'It exceeds token limits immediately',
          'It triggers password resets',
          'It translates text into another language',
        ],
        correct: 0,
        explanation: 'Self-assurance checks are unreliable; verify externally against primary databases or textbooks.',
        points: 2,
      },
      {
        prompt: 'Which technique best teaches a model your exact flashcard JSON or table layout?',
        options: ['Using ALL CAPS', 'Few-shot examples showing 2 exact sample rows', 'Repeating "please" three times', 'Shortening the prompt to 4 words'],
        correct: 1,
        explanation: 'Concrete examples anchor structural formatting precisely.',
        points: 2,
      },
      {
        prompt: 'A student writes: "My calculation gave 4.2%, confirm that’s right." What risk does this trigger?',
        options: ['Sycophantic agreement with a potentially wrong value', 'SQL injection', 'Hardware overflow', 'Rate limiting'],
        correct: 0,
        explanation: 'Leading prompts nudge models to confirm mistaken answers instead of computing independently.',
        points: 2,
      },
      {
        prompt: 'What is the proper role of "negative constraints" in a prompt?',
        options: [
          'Insulting the model so it tries harder',
          'Explicitly stating what to exclude (e.g., no jargon, no unverified stats, no spoilers)',
          'Blocking arithmetic operations',
          'Deleting user inputs',
        ],
        correct: 1,
        explanation: 'Negative constraints prevent predictable unwanted behaviors.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Iteratively refining prompts after inspecting the first draft usually produces better analytical depth than a single broad query.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Iterative refinement lets you tighten scope, fix gaps, and sharpen rubric criteria.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Separating source text from instructions with delimiters helps reduce prompt ambiguity.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Clear boundaries help models parse instructions vs. data cleanly.',
        points: 1,
      },
    ],
  }),

  // MCOO4: DAT-104
  buildCatalogCourse({
    index: 4,
    courseNumber: 'MCOO4',
    trackCode: 'DAT-104',
    title: 'Intro to SQL & Relational Queries',
    category: 'Data & Analytics',
    difficulty: 'foundation',
    durationWeeks: 3,
    priceZmw: 60,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Query relational databases confidently using SELECT filtering, multi-table JOINs, GROUP BY aggregations, NULL handling, and clean CTEs.',
    checkpointTitle: 'DAT-104 SQL Query & Join Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Which query correctly finds departments whose average salary exceeds 12,000?',
        options: [
          'SELECT dept, AVG(salary) FROM staff WHERE AVG(salary) > 12000 GROUP BY dept;',
          'SELECT dept, AVG(salary) FROM staff GROUP BY dept HAVING AVG(salary) > 12000;',
          'SELECT dept, AVG(salary) FROM staff HAVING salary > 12000;',
          'SELECT dept, salary FROM staff GROUP BY salary WHERE AVG(salary) > 12000;',
        ],
        correct: 1,
        explanation: '`WHERE` filters rows before grouping; `HAVING` filters grouped aggregate results.',
        points: 2,
      },
      {
        prompt: 'You want EVERY customer listed even if they have zero orders. Which JOIN preserves unmatched customers?',
        options: ['INNER JOIN', 'LEFT JOIN from customers to orders', 'RIGHT JOIN from customers to orders', 'CROSS JOIN'],
        correct: 1,
        explanation: '`LEFT JOIN` keeps every row from the left table (`customers`) and fills unmatched right columns with `NULL`.',
        points: 2,
      },
      {
        prompt: 'Which predicate safely selects rows where `phone` is missing?',
        options: ['WHERE phone = NULL', 'WHERE phone == NULL', 'WHERE phone IS NULL', 'WHERE phone <> ""'],
        correct: 2,
        explanation: 'In SQL three-valued logic, `= NULL` evaluates to UNKNOWN; use `IS NULL`.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: '`COUNT(*)` counts rows including NULLs, whereas `COUNT(column_name)` ignores NULL values in that column.',
        options: ['True', 'False'],
        correct: true,
        explanation: '`COUNT(col)` counts only non-null entries; `COUNT(*)` counts all returned rows.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Relational Tables, Keys & Core SELECT Filtering',
        week: 1,
        content:
          'Relational databases split entities into normalized tables linked by Primary Keys (`PK`, unique row identifier) and Foreign Keys (`FK`, reference to another table’s PK) to prevent redundant updates.\n\nWrite readable SQL using logical execution order in mind: `FROM` -> `WHERE` -> `GROUP BY` -> `HAVING` -> `SELECT` -> `ORDER BY` -> `LIMIT`. Always name explicit columns instead of `SELECT *` in production reports.\n\nUse parameterized comparisons (`BETWEEN`, `IN`, `LIKE` with `%` wildcard) and handle missing values cleanly with `IS NULL` / `IS NOT NULL`.',
        keyTakeaways:
          'Know SQL logical execution order. Filter nulls with `IS NULL`, never `= NULL`, and avoid `SELECT *` in production queries.',
        quizPrompt: 'Explain why an alias defined in `SELECT` cannot be referenced directly inside `WHERE`.',
        quizRubric: 'Because `WHERE` executes logically before `SELECT`, so the column alias does not exist yet.',
        quizQuestions: [
          {
            prompt: 'Which clause executes FIRST logically when SQL evaluates a query?',
            options: ['SELECT', 'ORDER BY', 'FROM', 'LIMIT'],
            correct: 2,
            explanation: 'SQL identifies source tables in `FROM` before filtering or projecting columns.',
          },
          {
            prompt: 'Which expression returns rows where status is either "open" or "pending"?',
            options: [
              'WHERE status IN ("open", "pending")',
              'WHERE status BETWEEN "open" AND "pending"',
              'WHERE status = "open" AND status = "pending"',
              'WHERE status LIKE "open"',
            ],
            correct: 0,
            explanation: '`IN` tests membership in a discrete list; `AND` would require a single cell to equal both values.',
          },
          {
            type: 'true_false',
            prompt: 'A Foreign Key ensures referential integrity by requiring values to exist in the referenced parent key.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'FK constraints block orphan records referencing non-existent parent rows.',
          },
        ],
      },
      {
        title: 'Multi-Table JOINs & Duplicate Fan-Out Risks',
        week: 2,
        content:
          '`INNER JOIN` returns only matched rows across tables. `LEFT JOIN` retains all rows from the left table and attaches matching right rows (or `NULL` if unmatched).\n\nBeware accidental fan-out: joining a `1-to-many` orders table directly to a `1-to-many` refunds table multiplies rows (`M x N`), inflating `SUM(amount)`. Pre-aggregate each child table in its own CTE before joining to the parent entity.\n\nAlways qualify ambiguous column names (`c.id`, `o.customer_id`) and verify join uniqueness by comparing row counts before and after each join.',
        keyTakeaways:
          'Check row counts after every JOIN. Pre-aggregate independent child tables in CTEs to prevent Cartesian fan-out.',
        quizPrompt: 'You put a filter `o.status = "paid"` inside `WHERE` after a `LEFT JOIN orders o`. What unintended effect occurs?',
        quizRubric: 'It filters out unmatched NULL rows and silently turns the `LEFT JOIN` into an `INNER JOIN`. Move it to the `ON` clause.',
        quizQuestions: [
          {
            prompt: 'Putting `WHERE right_table.status = \'active\'` after a `LEFT JOIN` effectively converts it into:',
            options: ['CROSS JOIN', 'INNER JOIN', 'FULL OUTER JOIN', 'UNION'],
            correct: 1,
            explanation: 'Unmatched rows have `NULL` status, which fails the `WHERE` equality test and drops the row.',
          },
          {
            prompt: 'How do you prevent double-counting revenue when joining `orders` to two separate `1-to-many` child tables?',
            options: [
              'Use `SELECT DISTINCT` on the final sum',
              'Pre-aggregate each child table separately before joining on the parent key',
              'Replace `LEFT JOIN` with `CROSS JOIN`',
              'Sort descending before summing',
            ],
            correct: 1,
            explanation: 'Aggregating to parent grain first guarantees a safe `1-to-1` join with zero row multiplication.',
          },
          {
            type: 'true_false',
            prompt: 'Comparing total row count before and after a `LEFT JOIN` helps detect unexpected many-to-many matches.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'If the right key is unique, row count stays equal; growth signals duplicate keys.',
          },
        ],
      },
      {
        title: 'Aggregations, GROUP BY, HAVING & Conditional CASE',
        week: 2,
        content:
          'Combine `SUM`, `AVG`, `MIN`, `MAX`, and `COUNT` with `GROUP BY` to roll transaction rows up to daily, monthly, or category totals. Every non-aggregated column in `SELECT` must appear in `GROUP BY`.\n\nUse `CASE WHEN ... THEN ... ELSE ... END` inside aggregates to compute pivots and ratios in one pass—for example: `SUM(CASE WHEN status = \'paid\' THEN amount ELSE 0 END)`.\n\nProtect division from zero errors using `NULLIF(denominator, 0)` so PostgreSQL/SQLite return `NULL` safely instead of crashing.',
        keyTakeaways:
          'Use `CASE WHEN` inside `SUM`/`COUNT` for conditional KPIs and `NULLIF(denom, 0)` to guard every ratio.',
        quizPrompt: 'Write a safe SQL expression for conversion rate given `orders` and `visits`.',
        quizRubric: '`CAST(orders AS NUMERIC) / NULLIF(visits, 0)` prevents both integer truncation and divide-by-zero errors.',
        quizQuestions: [
          {
            prompt: 'Why wrap denominators with `NULLIF(x, 0)` in SQL division?',
            options: [
              'It rounds results to 2 decimals',
              'It converts 0 to NULL to prevent division-by-zero errors',
              'It forces integer division',
              'It drops rows permanently from the table',
            ],
            correct: 1,
            explanation: 'Dividing by `NULL` yields `NULL` cleanly instead of terminating the query.',
          },
          {
            prompt: 'In PostgreSQL, what does `3 / 4` evaluate to without casting?',
            options: ['0.75', '0', '1', 'NULL'],
            correct: 1,
            explanation: 'Integer division truncates decimals to `0`; cast at least one operand to `NUMERIC`/`FLOAT`.',
          },
          {
            type: 'true_false',
            prompt: 'All non-aggregated columns listed in `SELECT` belong in the `GROUP BY` clause in standard SQL.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Standard SQL forbids ambiguous ungrouped columns alongside aggregates.',
          },
        ],
      },
      {
        title: 'CTEs, Subqueries & Date Bucketing',
        week: 3,
        content:
          'Common Table Expressions (`WITH cte AS (...)`) decompose complex nested subqueries into readable top-to-bottom pipelines. Name CTEs after their exact business grain (e.g., `monthly_revenue`, `active_subscribers`).\n\nBucket timestamps cleanly using `DATE_TRUNC(\'month\', created_at)` in PostgreSQL or `strftime(\'%Y-%m\', created_at)` in SQLite rather than string-slicing unpredictable formats.\n\nUse `COALESCE(discount, 0)` to replace missing numeric attributes before addition so a single `NULL` does not wipe out the entire row total (`100 + NULL = NULL`).',
        keyTakeaways:
          'Decompose queries with named CTEs. Always wrap nullable arithmetic terms in `COALESCE(..., 0)`.',
        quizPrompt: 'What does `100 + NULL` evaluate to in SQL, and how do you fix it?',
        quizRubric: 'It evaluates to `NULL`. Fix with `100 + COALESCE(val, 0)`.',
        quizQuestions: [
          {
            prompt: 'What does `COALESCE(a, b, 0)` return when `a` is NULL and `b` is 50?',
            options: ['NULL', '0', '50', 'Error'],
            correct: 2,
            explanation: '`COALESCE` returns the first non-null argument left to right.',
          },
          {
            prompt: 'What is the main advantage of CTEs (`WITH ... AS`) over deeply nested subqueries?',
            options: [
              'CTEs automatically create permanent database indexes',
              'They improve readability and allow step-by-step auditing of intermediate grains',
              'CTEs bypass authentication policies',
              'CTEs eliminate the need for primary keys',
            ],
            correct: 1,
            explanation: 'Readable modular CTEs simplify debugging and peer review.',
          },
          {
            type: 'true_false',
            prompt: '`UNION ALL` preserves duplicate rows and runs faster than `UNION` because it skips deduplication.',
            options: ['True', 'False'],
            correct: true,
            explanation: '`UNION` incurs sorting/hashing overhead to remove duplicates.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which SQL clause filters groups AFTER `GROUP BY` aggregates are computed?',
        options: ['WHERE', 'HAVING', 'ON', 'ORDER BY'],
        correct: 1,
        explanation: '`HAVING` filters aggregated group rows.',
        points: 2,
      },
      {
        prompt: 'A table has 5 rows: salaries `[100, 200, NULL, 300, 0]`. What does `AVG(salary)` return?',
        options: ['120', '150', '200', 'NULL'],
        correct: 1,
        explanation: 'SQL ignores NULL (`100+200+300+0 = 600`), dividing by 4 non-null rows = `150`.',
        points: 2,
      },
      {
        prompt: 'Which query counts customers who placed NO orders?',
        options: [
          'SELECT COUNT(*) FROM customers c INNER JOIN orders o ON c.id = o.customer_id WHERE o.id IS NULL',
          'SELECT COUNT(*) FROM customers c LEFT JOIN orders o ON c.id = o.customer_id WHERE o.id IS NULL',
          'SELECT COUNT(*) FROM customers c LEFT JOIN orders o ON c.id = o.customer_id WHERE o.id = NULL',
          'SELECT COUNT(*) FROM orders WHERE customer_id IS NULL',
        ],
        correct: 1,
        explanation: 'Anti-join pattern: `LEFT JOIN` followed by `WHERE right.pk IS NULL`.',
        points: 2,
      },
      {
        prompt: 'What happens to `price - discount` when `discount` is `NULL`?',
        options: ['Returns `price`', 'Returns `0`', 'Returns `NULL`', 'Raises syntax error'],
        correct: 2,
        explanation: 'Any arithmetic with `NULL` propagates `NULL`; wrap nullable fields with `COALESCE(discount, 0)`.',
        points: 2,
      },
      {
        prompt: 'Which expression safely avoids division-by-zero when calculating `revenue / units`?',
        options: ['revenue / NULLIF(units, 0)', 'revenue / COALESCE(units, 0)', 'NULLIF(revenue / units, 0)', 'IF(units, revenue)'],
        correct: 0,
        explanation: '`NULLIF(units, 0)` turns `0` into `NULL` before division executes.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Pre-aggregating independent one-to-many child tables in CTEs prevents inflated totals when joining them to a parent table.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Matching grain before joining removes Cartesian fan-out duplication.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: '`UNION` keeps duplicate rows across stacked queries.',
        options: ['True', 'False'],
        correct: false,
        explanation: '`UNION` deduplicates rows; `UNION ALL` retains duplicates.',
        points: 1,
      },
    ],
  }),

  // MCOO5: ACC-105
  buildCatalogCourse({
    index: 5,
    courseNumber: 'MCOO5',
    trackCode: 'ACC-105',
    title: 'Basic Bookkeeping & Chart of Accounts',
    category: 'Accounting & ERP',
    difficulty: 'foundation',
    durationWeeks: 3,
    priceZmw: 65,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Master double-entry bookkeeping, chart of accounts design, journal entries, trial balances, bank reconciliations, and month-end accruals.',
    checkpointTitle: 'ACC-105 Double-Entry & Trial Balance Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'A business buys equipment for ZMW 15,000 paying ZMW 5,000 cash and signing a ZMW 10,000 loan note. Which entry balances?',
        options: [
          'Dr Cash 5,000; Dr Loan 10,000; Cr Equipment 15,000',
          'Dr Equipment 15,000; Cr Cash 5,000; Cr Loan Payable 10,000',
          'Dr Expense 15,000; Cr Cash 15,000',
          'Dr Equipment 5,000; Cr Cash 5,000',
        ],
        correct: 1,
        explanation: 'Assets rise (Dr Equipment 15k), Cash drops (Cr 5k), and Liability rises (Cr Loan Payable 10k).',
        points: 2,
      },
      {
        prompt: 'Which account carries a normal CREDIT balance?',
        options: ['Accounts Receivable', 'Prepaid Rent', 'Accounts Payable', 'Office Salaries Expense'],
        correct: 2,
        explanation: 'Liabilities (like Accounts Payable), Equity, and Revenue carry normal credit balances.',
        points: 2,
      },
      {
        prompt: 'If a trial balance balances (Total Debits = Total Credits), which error could still exist?',
        options: [
          'Posting a debit with no credit',
          'Posting a sale to the wrong revenue sub-account or omitting a transaction entirely',
          'Transposing digits on only the credit line',
          'Entering an extra zero on the debit line only',
        ],
        correct: 1,
        explanation: 'Equal totals do not catch omitted entries, reversed entries, or wrong account classification.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Deposits in transit are added to the bank statement balance during a bank reconciliation.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'They are already recorded in the books and will appear on the bank statement next cycle.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Accounting Equation & Chart of Accounts Structure',
        week: 1,
        content:
          'Every transaction preserves `Assets = Liabilities + Equity`. Revenues increase Equity while Expenses and Drawings decrease Equity.\n\nA disciplined Chart of Accounts uses numeric ranges: `1xxx` Assets, `2xxx` Liabilities, `3xxx` Equity, `4xxx` Revenue, `5xxx` Cost of Goods Sold, and `6xxx` Operating Expenses. Leaving numeric gaps (e.g., `1010`, `1020`, `1030`) accommodates future accounts cleanly.\n\nDistinguish Balance Sheet accounts (permanent cumulative balances) from Income Statement accounts (temporary accounts closed to Retained Earnings each year-end).',
        keyTakeaways:
          'Organize accounts consistently (1xxx Assets through 6xxx Expenses). Assets and Expenses carry debit balances; Liabilities, Equity, and Revenue carry credit balances.',
        quizPrompt: 'Classify: Unearned Customer Deposit, Inventory, Utilities Expense, Retained Earnings.',
        quizRubric: 'Liability (2xxx), Asset (1xxx), Expense (6xxx), Equity (3xxx).',
        quizQuestions: [
          {
            prompt: 'Customer cash received BEFORE goods or services are delivered is recorded as:',
            options: ['Sales Revenue', 'Accounts Receivable', 'Unearned Revenue (Liability)', 'Owner Drawings'],
            correct: 2,
            explanation: 'Until performance obligations are met, the business owes the customer goods or a refund.',
          },
          {
            prompt: 'Which numbering block conventionally holds Liabilities?',
            options: ['1000–1999', '2000–2999', '4000–4999', '6000–6999'],
            correct: 1,
            explanation: 'Standard numbering uses 1xxx Assets, 2xxx Liabilities, 3xxx Equity, 4xxx Revenue, 5–6xxx Expenses.',
          },
          {
            type: 'true_false',
            prompt: 'Income Statement accounts reset to zero at the start of each new fiscal year.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Closing entries sweep revenues and expenses into Retained Earnings.',
          },
        ],
      },
      {
        title: 'Double-Entry Journals & Source Documents',
        week: 2,
        content:
          'Never post a journal entry without a verifiable source document—supplier invoice, bank receipt, delivery note, payroll schedule, or board resolution. Every entry must satisfy `Total Debits = Total Credits`.\n\nApply DEAD-CLIC to verify signs quickly: **D**ebit increases **E**xpenses, **A**ssets, and **D**rawings; **C**redit increases **L**iabilities, **I**ncome, and **C**apital/Equity.\n\nDocument every manual entry with a clear memo stating what happened, period covered, and preparer/reviewer sign-off.',
        keyTakeaways:
          'Use source documents for every entry. DEAD-CLIC anchors normal debit vs. credit balances reliably.',
        quizPrompt: 'Write the journal entry when a client pays ZMW 8,000 against a previously invoiced credit sale.',
        quizRubric: 'Dr Cash/Bank 8,000; Cr Accounts Receivable 8,000 (do NOT credit Revenue a second time).',
        quizQuestions: [
          {
            prompt: 'A customer pays an existing invoice balance. What is the correct entry?',
            options: [
              'Dr Cash; Cr Revenue',
              'Dr Cash; Cr Accounts Receivable',
              'Dr Accounts Receivable; Cr Cash',
              'Dr Revenue; Cr Accounts Payable',
            ],
            correct: 1,
            explanation: 'Revenue was already recognized when invoiced; payment swaps Receivable for Cash.',
          },
          {
            prompt: 'Purchasing inventory on 30-day supplier credit causes:',
            options: [
              'Asset up, Liability up',
              'Asset up, Equity up',
              'Asset down, Liability down',
              'Expense up, Cash down',
            ],
            correct: 0,
            explanation: 'Dr Inventory (asset up), Cr Accounts Payable (liability up).',
          },
          {
            type: 'true_false',
            prompt: 'Every posted journal entry must keep total debits equal to total credits.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Equality of debits and credits keeps the accounting equation balanced.',
          },
        ],
      },
      {
        title: 'Trial Balance & Adjusting Entries (Accruals/Prepayments)',
        week: 2,
        content:
          'Under accrual accounting, recognize revenue when earned and expenses when incurred—regardless of when cash moves. At month-end, record accrued expenses (utilities used, unpaid wages), prepaid amortization (1 month of a 12-month insurance policy), and depreciation.\n\nRemember: depreciation never credits the Fixed Asset cost directly; it credits **Accumulated Depreciation** (a contra-asset account) so original historical cost stays visible.\n\nAfter posting adjustments, run an Adjusted Trial Balance to feed the Income Statement and Balance Sheet cleanly.',
        keyTakeaways:
          'Adjustments match revenues and expenses to the exact period earned/incurred. Credit Accumulated Depreciation, never Cash.',
        quizPrompt: 'A firm paid ZMW 12,000 on Jan 1 for 12-month insurance. What adjusting entry is posted Jan 31?',
        quizRubric: 'Dr Insurance Expense 1,000; Cr Prepaid Insurance 1,000.',
        quizQuestions: [
          {
            prompt: 'Unpaid December salaries of ZMW 22,000 owed to staff on Dec 31 require:',
            options: [
              'No entry until cash is paid in January',
              'Dr Salaries Expense 22,000; Cr Accrued Wages Payable 22,000',
              'Dr Cash 22,000; Cr Salaries Expense 22,000',
              'Dr Prepaid Wages 22,000; Cr Bank 22,000',
            ],
            correct: 1,
            explanation: 'Accrual records the December expense and corresponding liability on Dec 31.',
          },
          {
            prompt: 'What type of account is Accumulated Depreciation?',
            options: ['Expense', 'Liability', 'Contra-Asset', 'Revenue'],
            correct: 2,
            explanation: 'It carries a credit balance offsetting the gross cost of fixed assets on the Balance Sheet.',
          },
          {
            type: 'true_false',
            prompt: 'Recording depreciation directly reduces the Cash balance.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Depreciation is a non-cash allocation of historical asset cost.',
          },
        ],
      },
      {
        title: 'Bank Reconciliation & Sub-Ledger Controls',
        week: 3,
        content:
          'Perform a bank reconciliation every month before closing the books. Adjust the **bank statement balance** by adding deposits in transit and subtracting outstanding uncashed cheques.\n\nAdjust the **book (GL cash) balance** by subtracting bank fees, dishonored cheques, and automatic charges, and adding bank interest earned or direct customer transfers. Record journal entries for every book-side adjustment—never for timing items already recorded in the books.\n\nTie Accounts Receivable and Payable sub-ledger aging totals back to the General Ledger control accounts each month to catch misposted manual journals early.',
        keyTakeaways:
          'Adjusted Bank Balance must equal Adjusted Book Balance. Post journal entries only for book-side reconciling items.',
        quizPrompt: 'A ZMW 250 bank service fee appears on the bank statement but not in the GL. What action is required?',
        quizRubric: 'Subtract ZMW 250 from book balance and post Dr Bank Fees Expense 250; Cr Bank 250.',
        quizQuestions: [
          {
            prompt: 'Which item requires a journal entry in the company’s General Ledger?',
            options: ['Outstanding cheque', 'Deposit in transit', 'Monthly bank account maintenance fee', 'Bank statement typographical error'],
            correct: 2,
            explanation: 'Fees not yet recorded in the books require a GL entry to update cash and expense.',
          },
          {
            prompt: 'An uncashed supplier cheque written on the 29th should be:',
            options: [
              'Added to the bank statement balance',
              'Subtracted from the bank statement balance',
              'Reversed out of Expenses',
              'Recorded as Loan Payable',
            ],
            correct: 1,
            explanation: 'The supplier has not presented the cheque yet, so the bank balance is temporarily higher.',
          },
          {
            type: 'true_false',
            prompt: 'AR aging sub-ledger totals should match the Accounts Receivable control account in the General Ledger at month-end.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Any variance signals direct manual posting to the control account or cut-off error.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which equation always holds across every valid Balance Sheet?',
        options: [
          'Assets = Revenues - Expenses',
          'Assets = Liabilities + Equity',
          'Assets + Liabilities = Equity',
          'Cash = Profit + Loans',
        ],
        correct: 1,
        explanation: 'The fundamental accounting identity balances resources owned against creditor and owner claims.',
        points: 2,
      },
      {
        prompt: 'Paying ZMW 3,600 for 6 months of advance rent initially creates:',
        options: ['Dr Rent Expense 3,600; Cr Cash 3,600', 'Dr Prepaid Rent 3,600; Cr Cash 3,600', 'Dr Cash 3,600; Cr Rent Payable 3,600', 'Dr Equity 3,600; Cr Cash 3,600'],
        correct: 1,
        explanation: 'Prepaid rent is an asset expensed at ZMW 600 per month as occupied.',
        points: 2,
      },
      {
        prompt: 'A trial balance differs by ZMW 1,800 (divisible by 9). What is the classic likely cause?',
        options: ['A balanced entry omitted completely', 'A transposition error (e.g., typing 8,600 instead of 6,800)', 'Charging an expense to an asset account', 'Posting revenue twice'],
        correct: 1,
        explanation: 'Digit transposition variances are always divisible by 9.',
        points: 2,
      },
      {
        prompt: 'Which adjusting entry records monthly depreciation of ZMW 1,200 on machinery?',
        options: [
          'Dr Accumulated Depreciation 1,200; Cr Cash 1,200',
          'Dr Depreciation Expense 1,200; Cr Accumulated Depreciation 1,200',
          'Dr Machinery 1,200; Cr Depreciation Expense 1,200',
          'Dr Cash 1,200; Cr Machinery 1,200',
        ],
        correct: 1,
        explanation: 'Debit expense and credit the contra-asset account Accumulated Depreciation.',
        points: 2,
      },
      {
        prompt: 'During reconciliation: Bank statement = ZMW 20,000, deposits in transit = 3,000, outstanding cheques = 1,500. Adjusted bank balance is:',
        options: ['ZMW 15,500', 'ZMW 18,500', 'ZMW 21,500', 'ZMW 24,500'],
        correct: 2,
        explanation: '`20,000 + 3,000 - 1,500 = ZMW 21,500`.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Unearned revenue is classified as an Asset until the goods are shipped.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Unearned revenue is a Liability representing performance owed to the customer.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Reconciling sub-ledgers to GL control accounts helps catch unposted invoices and misclassified entries.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Control reconciliations confirm completeness and accuracy of balances.',
        points: 1,
      },
    ],
  }),
];

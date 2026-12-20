import { buildCatalogCourse } from './catalogBuilder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const CATALOG_PART_4: ShortCourse[] = [
  // MCOO16: SYS-601
  buildCatalogCourse({
    index: 16,
    courseNumber: 'MCOO16',
    trackCode: 'SYS-601',
    title: 'Digital Literacy & Research Systems',
    category: 'AI & Systems',
    difficulty: 'foundation',
    durationWeeks: 6,
    priceZmw: 100,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Build reliable academic and workplace knowledge workflows: cloud backups, file taxonomy, Boolean database search, reference managers, security hygiene, and reproducible note systems.',
    checkpointTitle: 'SYS-601 Mid-Term Research Workflow Practical',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'Which Boolean search returns peer-reviewed studies on irrigation OR drip systems specifically in maize, excluding tobacco?',
        options: [
          'irrigation AND drip AND maize OR tobacco',
          '(irrigation OR "drip system") AND maize NOT tobacco',
          'irrigation NOT maize OR tobacco',
          'drip OR maize AND tobacco',
        ],
        correct: 1,
        explanation: 'Parentheses group OR synonyms correctly, AND narrows to maize, and NOT excludes tobacco.',
        points: 2,
      },
      {
        prompt: 'What does the 3-2-1 backup rule specify?',
        options: [
          '3 passwords changed every 2 months by 1 admin',
          '3 copies of data, on 2 different storage media, with 1 copy stored off-site/cloud',
          '3 folders inside 2 laptops sharing 1 USB stick',
          'Delete drafts every 3 weeks',
        ],
        correct: 1,
        explanation: '3-2-1 protects work against accidental deletion, disk failure, and local theft/fire.',
        points: 2,
      },
      {
        prompt: 'Which practice eliminates "Final_v2_REALLY_FINAL_edit.docx" chaos?',
        options: [
          'Saving drafts on the Desktop',
          'ISO dates (`YYYY-MM-DD`) + structured version numbers (`v01`, `v02`) + cloud version history',
          'Removing file extensions',
          'Emailing files to yourself with blank subjects',
        ],
        correct: 1,
        explanation: 'ISO-dated naming sorts chronologically across every operating system.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Using a reference manager (Zotero/Mendeley) automates in-text citations and bibliography style switching accurately—provided imported metadata is checked.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Always audit auto-imported titles, authors, and DOIs once for missing capitalization or dates.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'File Taxonomy, Naming Conventions & Folder Architecture',
        week: 1,
        content:
          'Design a predictable top-level hierarchy (`01_Admin`, `02_Courses`, `03_Research`, `04_Data`, `05_Archive`) limited to 3–4 nesting levels. Prefix filenames with ISO 8601 dates (`2026-04-12_PolicyBrief_v02.pdf`) so alphabetical sorting matches chronological order automatically.\n\nKeep raw downloads, active drafts, and final submitted deliverables strictly separated. Avoid spaces and punctuation (`&`, `#`, `/`) in dataset filenames consumed by code or cloud tools.',
        keyTakeaways:
          'Adopt ISO `YYYY-MM-DD` date prefixes and shallow folder trees. Avoid special characters in technical filenames.',
        quizPrompt: 'Rename `"draft report march final!!.docx"` into a clean sortable filename.',
        quizRubric: '`2026-03-18_energy-tariff-report_v01.docx`.',
        quizQuestions: [
          {
            prompt: 'Why is `YYYY-MM-DD` preferred over `DD-MM-YYYY` in digital filenames?',
            options: [
              'Shorter character count',
              'Alphabetical sort order matches true chronological order across years and months',
              'Windows rejects dashes',
              'PDF viewers require it',
            ],
            correct: 1,
            explanation: 'Year-month-day sorts cleanly even across multi-year project archives.',
          },
          {
            prompt: 'Which character set is safest for code and cross-platform data filenames?',
            options: ['Spaces and emoji', 'Lowercase letters, digits, hyphens, and underscores', 'Slashes and colons', 'Question marks'],
            correct: 1,
            explanation: 'Safe ASCII characters avoid broken URLs, shell scripts, and sync errors.',
          },
          {
            type: 'true_false',
            prompt: 'Keeping final submitted PDFs distinct from editable working drafts prevents accidental overwrites.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Archive frozen submissions separately from active revisions.',
          },
        ],
      },
      {
        title: 'Cloud Sync, Version History & 3-2-1 Backup Hygiene',
        week: 2,
        content:
          'Remember: **cloud sync is NOT a full backup**—if malware or accidental deletion wipes a local folder, sync mirrors the deletion to the cloud too. Follow the **3-2-1 Rule**: keep 3 copies of critical research, across 2 distinct media types (laptop SSD + external drive or cloud), with 1 copy off-site/immutable.\n\nTest restoring one file from backup every quarter so you know recovery works before a thesis deadline arrives.',
        keyTakeaways:
          'Protect critical academic and business files using 3-2-1 backups and immutable version history.',
        quizPrompt: 'Why is a laptop synced only to one Drive folder vulnerable to ransomware?',
        quizRubric: 'Encrypted local files automatically sync over clean cloud copies unless immutable version snapshots exist off-line.',
        quizQuestions: [
          {
            prompt: 'In the 3-2-1 backup strategy, what does the "1" stand for?',
            options: ['1 password only', '1 copy stored off-site (separate physical location or cloud)', '1 flash drive on your keychain', '1 backup per year'],
            correct: 1,
            explanation: 'Off-site redundancy survives local fire, theft, or flooding.',
          },
          {
            prompt: 'Which action proves a backup strategy actually works?',
            options: ['Checking the green sync icon once', 'Performing a periodic test restore of a sample file', 'Buying a bigger laptop bag', 'Renaming the backup folder'],
            correct: 1,
            explanation: 'Untested backups frequently fail during real emergencies.',
          },
          {
            type: 'true_false',
            prompt: 'Leaving your only external backup drive permanently plugged into your laptop exposes both copies to ransomware simultaneously.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Disconnect external backup drives between scheduled snapshots.',
          },
        ],
      },
      {
        title: 'Boolean Search & Scholarly Database Discovery',
        week: 3,
        content:
          'Move beyond casual keyword typing. Combine **exact phrase quotes** (`"supply chain resilience"`), **Boolean operators** (`AND`, `OR`, `NOT`), **parentheses** for precedence, and **truncation** (`agricult*` matches agriculture, agricultural, smallholder agriculture) inside scholarly indexes.\n\nUse **citation chaining**: once you find one landmark paper, inspect its *References* (backward chaining) and *Cited By* list (forward chaining) to map the full literature rapidly.',
        keyTakeaways:
          'Use parentheses around OR synonym groups, quote exact phrases, and chain forward/backward from core peer-reviewed papers.',
        quizPrompt: 'Why does `("microfinance" OR "digital credit") AND repayment` return better literature than typing 4 loose words?',
        quizRubric: 'Groups synonymous terms explicitly and enforces that repayment appears alongside either financing term.',
        quizQuestions: [
          {
            prompt: 'Which wildcard retrieves `economist`, `economics`, `economy`, and `economic` in most academic databases?',
            options: ['econom*', 'econom!', 'econom#', 'econom='],
            correct: 0,
            explanation: 'Asterisk truncation matches variant word endings sharing the stem.',
          },
          {
            prompt: 'Inspecting newer papers that cite a seminal 2018 study is called:',
            options: ['Forward citation chaining', 'Backward chaining', 'Random sampling', 'Keyword stuffing'],
            correct: 0,
            explanation: 'Forward chaining locates recent replications, critiques, and updates.',
          },
          {
            type: 'true_false',
            prompt: 'Quotation marks force search engines to look for words in exact adjacent order.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Exact phrase matching boosts precision dramatically.',
          },
        ],
      },
      {
        title: 'Reference Managers & Literature Extraction Matrices',
        week: 4,
        content:
          'Manage PDFs and bibliographies in a structured tool (e.g., Zotero) importing metadata by **DOI** rather than hand-typing references. Verify every imported record for sentence-case titles, complete authors, journal volume/pages, and accurate publication year.\n\nTrack readings inside a **Literature Synthesis Matrix** (Columns: Author/Year | Research Question | Data/Sample | Method | Key Finding | Limitation | How It Connects to My Topic) instead of isolated highlights.',
        keyTakeaways:
          'Import citations via DOI and verify metadata once. Synthesize across studies inside a structured matrix.',
        quizPrompt: 'Why build a Literature Synthesis Matrix rather than summarizing one paper per page sequentially?',
        quizRubric: 'A matrix lets you compare methodologies, sample sizes, contradictions, and research gaps side by side across themes.',
        quizQuestions: [
          {
            prompt: 'What unique persistent identifier imports accurate journal metadata into reference managers in one click?',
            options: ['ISBN-only', 'DOI (Digital Object Identifier)', 'Page count', 'PDF filename'],
            correct: 1,
            explanation: 'DOIs resolve permanently to authoritative publisher metadata.',
          },
          {
            prompt: 'Which column belongs inside a high-value Literature Synthesis Matrix?',
            options: ['Font color of the PDF', 'Method, sample size, key finding, and methodological limitation', 'Download hour', 'Number of images'],
            correct: 1,
            explanation: 'Capturing method and limitations helps critique evidence quality rigorously.',
          },
          {
            type: 'true_false',
            prompt: 'Automated DOI imports never contain capitalization or missing-field errors and require zero proofreading.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Always proofread citation metadata before generating final bibliographies.',
          },
        ],
      },
      {
        title: 'Digital Security, Password Managers & Privacy Basics',
        week: 5,
        content:
          'Protect research accounts and participant data with unique **16+ character passphrases** stored in a reputable password manager, paired with **app-based or hardware Multi-Factor Authentication (MFA)**—never reuse one password across email, banking, and study portals.\n\nDe-identify interview transcripts and survey files before cloud sharing by separating participant contact keys (stored encrypted separately) from numeric participant IDs (`P-001`). Check URL domains carefully before signing in to spot phishing clones.',
        keyTakeaways:
          'Use unique password-manager passphrases + MFA everywhere. Separate personal identifiers from analytic research files.',
        quizPrompt: 'Why is separating participant names/phone numbers into an encrypted crosswalk key critical in field research?',
        quizRubric: 'If analytic transcripts or spreadsheets are leaked, respondents cannot be personally identified.',
        quizQuestions: [
          {
            prompt: 'Which authentication setup provides the strongest practical protection against account takeover?',
            options: [
              'Short memorable password reused across 5 sites',
              'Unique random password per site stored in a password manager + MFA',
              'Writing passwords on a sticky note on your monitor',
              'Adding "!" at the end of last year’s password',
            ],
            correct: 1,
            explanation: 'Unique credentials block credential-stuffing attacks; MFA blocks leaked-password logins.',
          },
          {
            prompt: 'Before sharing interview transcripts with a research team, you should:',
            options: [
              'Leave full names and phone numbers inside the filename',
              'Replace personal identifiers with anonymized participant codes and secure the key separately',
              'Post raw audio publicly on social media',
              'Convert files to screenshots',
            ],
            correct: 1,
            explanation: 'De-identification protects respondent confidentiality and ethical compliance.',
          },
          {
            type: 'true_false',
            prompt: 'Inspecting the exact sender domain and hover URL helps detect phishing emails impersonating official portals.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Look-alike domains often mimic real services visually.',
          },
        ],
      },
      {
        title: 'Integrated Knowledge Systems & Collaboration SOPs',
        week: 6,
        content:
          'Tie everything together with a single **Project README** at the root of every research or team folder listing folder contents, naming rules, active owners, and decision changelog. Agree on collaboration etiquette: use tracked changes and `@mentions` for action comments, archive superseded drafts into `/archive/`, and schedule weekly 15-minute file/backup hygiene checks.\n\nStandardize document exports (embed fonts in PDFs, set descriptive titles, verify accessibility/contrast) before distributing externally.',
        keyTakeaways:
          'A concise root README turns messy shared folders into self-documenting team systems.',
        quizPrompt: 'List four essential sections to include in a shared research folder’s `README.txt`.',
        quizRubric: 'Project purpose, folder layout map, file naming convention, data/backup contact owner, and revision changelog.',
        quizQuestions: [
          {
            prompt: 'What is the purpose of a `README` file in a collaborative project directory?',
            options: [
              'To replace backups',
              'To document folder structure, naming rules, data sources, and current version owners for teammates',
              'To encrypt spreadsheets',
              'To disable spellcheck',
            ],
            correct: 1,
            explanation: 'Self-documenting workspaces cut onboarding friction and prevent misfiled work.',
          },
          {
            prompt: 'When submitting final documents externally, which format best preserves layout and fonts across devices?',
            options: ['Unembedded `.docx`', 'PDF with embedded fonts', 'Screenshot pasted into email', 'Plain `.txt`'],
            correct: 1,
            explanation: 'PDF locks typography, margins, and chart layout consistently across platforms.',
          },
          {
            type: 'true_false',
            prompt: 'Moving outdated drafts to an `/archive/` subfolder preserves history while keeping the active folder uncluttered.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Clear separation prevents teammates from editing obsolete versions.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which Boolean query finds articles about solar pumps OR boreholes for maize farming, excluding wheat?',
        options: [
          '("solar pump" OR borehole) AND maize NOT wheat',
          'solar pump AND borehole OR maize AND wheat',
          'maize NOT solar OR wheat',
          'borehole OR wheat AND maize',
        ],
        correct: 0,
        explanation: 'Proper parentheses preserve OR grouping before AND/NOT operators apply.',
        points: 2,
      },
      {
        prompt: 'Which setup satisfies the 3-2-1 backup standard for a dissertation?',
        options: [
          '3 copies inside the same laptop folder',
          'Working copy on laptop SSD + encrypted external SSD backup + off-site cloud backup with version history',
          'Laptop + synced cloud only with no versions',
          'Single USB drive kept in your pocket',
        ],
        correct: 1,
        explanation: '3 copies, 2 distinct media, 1 off-site.',
        points: 2,
      },
      {
        prompt: 'Which filename sorts chronologically and remains script-safe?',
        options: ['FinalDraft_April.docx', '2026-04-09_field-survey_v02.csv', '09/04/2026 survey!.csv', 'NEW_FINAL_FINAL.csv'],
        correct: 1,
        explanation: 'ISO date prefix + lowercase hyphen/underscore + explicit version tag.',
        points: 2,
      },
      {
        prompt: 'What protects research respondents if a cloud spreadsheet link is accidentally exposed?',
        options: [
          'Using bright header colors',
          'De-identifying records via numeric IDs and storing the identity crosswalk separately encrypted',
          'Sorting rows alphabetically',
          'Deleting timestamps',
        ],
        correct: 1,
        explanation: 'Separating personally identifiable information minimizes privacy harm.',
        points: 2,
      },
      {
        prompt: 'Which identifier lets reference managers fetch accurate citation metadata reliably?',
        options: ['DOI', 'Word count', 'Download date', 'File size'],
        correct: 0,
        explanation: 'DOIs uniquely resolve to canonical publisher metadata.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Cloud folder sync alone protects against ransomware overwriting files without version history.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Sync replicates local deletions/corruption unless immutable versions or offline backups exist.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Pairing unique password-manager passwords with MFA strongly defends against credential stuffing attacks.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Unique passwords prevent cross-site reuse; MFA blocks unauthorized sign-ins.',
        points: 1,
      },
    ],
  }),

  // MCOO17: AI-602
  buildCatalogCourse({
    index: 17,
    courseNumber: 'MCOO17',
    trackCode: 'AI-602',
    title: 'Applied AI Verification & Workflows',
    category: 'AI & Systems',
    difficulty: 'foundation',
    durationWeeks: 6,
    priceZmw: 115,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Design repeatable human-in-the-loop AI workflows with strict hallucination audits, retrieval grounding, structured JSON outputs, privacy safeguards, and evaluation rubrics.',
    checkpointTitle: 'AI-602 Mid-Term Verification & Grounding Exam',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'What is "hallucination" in generative AI outputs?',
        options: [
          'Slow internet latency',
          'Plausible, fluent claims, citations, or figures fabricated without factual basis',
          'Low screen brightness',
          'Encrypted JSON responses',
        ],
        correct: 1,
        explanation: 'Language models predict probable token sequences—not verified ground-truth truth tables.',
        points: 2,
      },
      {
        prompt: 'Which workflow dramatically reduces invented policy answers when summarizing internal SOP manuals?',
        options: [
          'Increasing creativity temperature to 1.5',
          'Retrieval-grounded prompting citing exact page/clause snippets from supplied documents + human spot check',
          'Asking the model to guess politely',
          'Removing all source documents',
        ],
        correct: 1,
        explanation: 'Constraining answers strictly to retrieved excerpts with required quotes makes verification instant.',
        points: 2,
      },
      {
        prompt: 'Which data should NEVER be pasted into unapproved public AI chat tools?',
        options: [
          'Publicly published textbook definitions',
          'Customer IDs, payroll records, patient clinical notes, or confidential contracts/API keys',
          'Generic Python sorting questions',
          'Blank spreadsheet templates',
        ],
        correct: 1,
        explanation: 'Sensitive PII, secrets, and regulated records require approved private environments or redaction.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Evaluating an AI workflow on a fixed set of 15–20 labeled test cases exposes regressions before team-wide rollout.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Golden test sets turn prompt tweaks into measurable engineering experiments.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Task Decomposition & Human-in-the-Loop Architecture',
        week: 1,
        content:
          'Never ask a single giant prompt to read, analyze, compute, verify, and format a critical deliverable. Decompose workflows into **small auditable stages**: (1) Extract structured facts -> (2) Compute arithmetic in deterministic code/Excel -> (3) Draft narrative strictly from verified outputs -> (4) Run independent human sign-off.\n\nUse the **Automation Fit Matrix**: high-repetition + low-risk drafts suit high assistance; high-stakes legal, medical, financial, or grading judgments require mandatory human review gates.',
        keyTakeaways:
          'Keep math in spreadsheets/code and keep final judgment with accountable humans. Break workflows into verifiable stages.',
        quizPrompt: 'Why compute invoice totals in Python/SQL/Excel rather than asking a language model to sum 200 rows mentally?',
        quizRubric: 'Deterministic arithmetic engines guarantee exact results; LLMs can make silent rounding or dropped-row errors.',
        quizQuestions: [
          {
            prompt: 'Which task is best handled by deterministic code/formulas rather than free-text LLM generation?',
            options: [
              'Brainstorming email subject line angles',
              'Summing 450 invoice lines and verifying tax calculations exactly',
              'Drafting a plain-language meeting outline',
              'Generating practice quiz prompts',
            ],
            correct: 1,
            explanation: 'Use deterministic calculators for exact math and compliance rules.',
          },
          {
            prompt: 'Where should a human reviewer sit in a high-stakes AI workflow?',
            options: [
              'Nowhere—ship raw model outputs automatically',
              'At explicit approval gates verifying facts, numbers, and compliance before external release',
              'Only after customers complain',
              'Only on Fridays',
            ],
            correct: 1,
            explanation: 'Human-in-the-loop accountability prevents costly public errors.',
          },
          {
            type: 'true_false',
            prompt: 'Breaking a multi-step prompt into sequential stages simplifies locating where an error entered.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Intermediate outputs let you inspect extraction separately from drafting.',
          },
        ],
      },
      {
        title: 'Grounding, Source Quoting & Hallucination Audits',
        week: 2,
        content:
          'Require **extractive evidence before synthesis**: instruct workflows to pull exact verbatim quotes with document/page IDs first, then answer solely from those quotes—and explicitly output `"Not found in provided sources"` when absent.\n\nRun a 4-point **Verification Checklist**: (1) Verify every statistic/date against source, (2) Open every URL/DOI cited, (3) Check inverted logic/negations ("does NOT apply"), (4) Compare totals independently.',
        keyTakeaways:
          'Force verbatim source quotes + explicit abstention ("Not found") to eliminate guesswork.',
        quizPrompt: 'How does allowing an AI assistant to answer `"INSUFFICIENT_EVIDENCE"` improve accuracy?',
        quizRubric: 'Removes implicit pressure to invent plausible filler when source documents omit the answer.',
        quizQuestions: [
          {
            prompt: 'Which instruction best lowers fabricated facts when querying uploaded PDFs?',
            options: [
              'Write confidently with no caveats',
              'Answer only using verbatim excerpts from the source; output "Not in source" if missing',
              'Add extra background trivia from memory',
              'Double output word count',
            ],
            correct: 1,
            explanation: 'Explicit abstention permission slashes hallucination rates.',
          },
          {
            prompt: 'You spot a subtle negation flip ("not eligible" summarized as "eligible"). Which verification step catches this?',
            options: [
              'Word count check',
              'Cross-checking every policy rule/condition directly against the quoted original clause',
              'Spellcheck',
              'Reading only the executive headline',
            ],
            correct: 1,
            explanation: 'Exact clause verification catches critical polarity inversions.',
          },
          {
            type: 'true_false',
            prompt: 'Fluent, confident grammar strongly proves a generated answer is factually accurate.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Models write fluent prose equally well for true facts and fabrications.',
          },
        ],
      },
      {
        title: 'Structured Outputs & Reusable Prompt Templates',
        week: 3,
        content:
          'Free-form paragraphs break downstream automation. Request **strict schemas** (JSON or exact Markdown table columns) with enumerated allowed values (e.g., `"risk_level": "low" | "medium" | "high"`) and required keys.\n\nVersion-control shared team prompt templates with owner, purpose, input schema, expected output schema, and known failure modes—never scatter copy-pasted prompts across personal chat histories.',
        keyTakeaways:
          'Constrained JSON/table schemas make AI outputs predictable, auditable, and easy to validate programmatically.',
        quizPrompt: 'Name two benefits of enforcing enum values like `["low","medium","high"]` in extracted triage outputs.',
        quizRubric: 'Prevents synonymous drift ("urgent", "critical", "severe") and allows automatic dashboard grouping or rule routing.',
        quizQuestions: [
          {
            prompt: 'Why specify an explicit JSON or Markdown table schema for extraction tasks?',
            options: [
              'It makes outputs longer',
              'It ensures consistent field names and validates cleanly in downstream sheets/scripts',
              'It prevents network drops',
              'It encrypts data automatically',
            ],
            correct: 1,
            explanation: 'Predictable structures remove manual copy-paste cleanup.',
          },
          {
            prompt: 'What happens if you paste untrusted raw user text into a prompt without separating it from system instructions?',
            options: [
              'Faster sorting',
              'Prompt injection risk where text inside the data tries to override your rules',
              'Lower memory usage',
              'Automatic backup',
            ],
            correct: 1,
            explanation: 'Use clear delimiters and least-privilege output validation against untrusted text.',
          },
          {
            type: 'true_false',
            prompt: 'Shared team prompt libraries should record version history, sample inputs, and known edge-case limitations.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Documented templates prevent regressions when staff edit prompts.',
          },
        ],
      },
      {
        title: 'Privacy, Redaction & Responsible Data Handling',
        week: 4,
        content:
          'Classify information before prompting: **Public**, **Internal**, **Confidential**, or **Restricted (PII/Health/Secrets)**. Redact names, NRC/national IDs, phone numbers, bank accounts, and secret keys before any approved external processing—replace them with reversible local tokens (`[CLIENT_A]`, `[ACCT_01]`).\n\nNever paste API keys, `.env` files, or production database passwords into chat windows.',
        keyTakeaways:
          'Redact personally identifiable data and credentials prior to prompting. Classify sensitivity before choosing tools.',
        quizPrompt: 'How do you safely draft a sensitive client dispute email using an AI writing assistant?',
        quizRubric: 'Replace real names, account numbers, contract sums, and addresses with neutral placeholders locally, then re-insert verified details offline.',
        quizQuestions: [
          {
            prompt: 'Before asking an AI tool to help debug a configuration error, what must you strip from the pasted snippet?',
            options: ['Indentation spaces', 'API keys, passwords, database tokens, and customer emails', 'Comment lines', 'Brackets'],
            correct: 1,
            explanation: 'Leaking live secrets exposes systems immediately and requires immediate key rotation.',
          },
          {
            prompt: 'Replacing `"Jane Banda, Account 0048291"` with `"[CUSTOMER_1], [ACCT_1]"` before drafting is called:',
            options: ['Encryption hacking', 'Pseudonymization / redaction', 'Upcoding', 'Hallucination'],
            correct: 1,
            explanation: 'Removing direct identifiers minimizes privacy exposure while preserving drafting utility.',
          },
          {
            type: 'true_false',
            prompt: 'Sharing unredacted patient medical records with public consumer chat apps violates healthcare privacy standards.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Sensitive health records require strict access controls and regulatory compliance.',
          },
        ],
      },
      {
        title: 'Evaluation Rubrics, Golden Test Sets & Drift Monitoring',
        week: 5,
        content:
          'Never deploy a workflow based on "it looked good once." Build a **Golden Test Set** of 15–25 realistic inputs including tricky edge cases (blank fields, ambiguous dates, conflicting clauses, out-of-scope requests).\n\nScore outputs against a binary/numeric **Rubric**: Grounding/Faithfulness (0–2), Completeness (0–2), Format Compliance (pass/fail), and Action Safety (pass/fail). Re-run the full set whenever you change prompts or model versions.',
        keyTakeaways:
          'Test prompt edits against a consistent golden set with clear pass/fail criteria instead of relying on gut feel.',
        quizPrompt: 'Why include "unanswerable" or missing-data cases inside a prompt test suite?',
        quizRubric: 'To verify the workflow abstains honestly instead of fabricating plausible wrong answers.',
        quizQuestions: [
          {
            prompt: 'What belongs inside a "Golden Test Set" for evaluating an invoice extraction workflow?',
            options: [
              'Only 2 spotless textbook sample invoices',
              '20 diverse real/sanitized cases including skewed scans, missing VAT, multi-page items, and credit notes',
              'Blank white pages only',
              'Random song lyrics',
            ],
            correct: 1,
            explanation: 'Edge cases reveal real-world failure modes before deployment.',
          },
          {
            prompt: 'When a teammate improves a prompt for Case #3, why re-run Cases #1–#20?',
            options: [
              'To use more tokens',
              'To ensure fixing one edge case did not introduce silent regressions on other cases',
              'To reset login cookies',
              'To delete audit logs',
            ],
            correct: 1,
            explanation: 'Regression testing protects overall workflow reliability.',
          },
          {
            type: 'true_false',
            prompt: 'Clear pass/fail format and grounding checks make team evaluations far more consistent than vague "looks good" ratings.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Objective rubrics minimize subjective bias across reviewers.',
          },
        ],
      },
      {
        title: 'End-to-End Operational Playbooks & Governance',
        week: 6,
        content:
          'Package proven workflows into a 1-page **AI Standard Operating Procedure (SOP)**: Purpose & Approved Scope, Allowed Data Classification, Step-by-Step Inputs/Prompts, Mandatory Verification Checklist, Escalation Owner, and Fallback Manual Process when tools are unavailable.\n\nLog sample error rates monthly (e.g., edits required per 100 drafts) so teams track real time saved net of verification effort.',
        keyTakeaways:
          'Measure *net time saved after verification*, document fallback manual paths, and publish clear ownership for every live workflow.',
        quizPrompt: 'Why track "editing + verification time" alongside "draft generation time"?',
        quizRubric: 'If fixing errors takes longer than writing manually, the workflow delivers negative net ROI and needs redesign.',
        quizQuestions: [
          {
            prompt: 'Which metric accurately measures genuine productivity gain from an AI-assisted workflow?',
            options: [
              'Prompts typed per day',
              'Total end-to-end time (prompting + verification + editing) compared to baseline quality',
              'Longest output paragraph',
              'Zero human checks',
            ],
            correct: 1,
            explanation: 'Net time-to-verified-output captures real operational efficiency.',
          },
          {
            prompt: 'Why keep a documented manual fallback inside an AI SOP?',
            options: [
              'To print extra paper',
              'To preserve business continuity if external tools suffer outages, pricing changes, or policy restrictions',
              'To slow down adoption',
              'To skip QA reviews',
            ],
            correct: 1,
            explanation: 'Operational resilience avoids single points of vendor failure.',
          },
          {
            type: 'true_false',
            prompt: 'Tracking monthly error/rework rates shows whether prompt updates genuinely improved accuracy over time.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Continuous measurement prevents silent quality drift.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which architectural split gives the highest reliability for financial summary memos?',
        options: [
          'Ask an LLM to sum raw CSV numbers and email clients directly',
          'Calculate all numbers in SQL/Excel -> feed verified summary table to LLM for drafting -> human reviews and signs off',
          'Skip formulas and prompt "double-check your math"',
          'Increase creativity setting for variance analysis',
        ],
        correct: 1,
        explanation: 'Deterministic calculation + grounded drafting + human sign-off minimizes error risk.',
        points: 2,
      },
      {
        prompt: 'What is the most effective instruction to suppress fabricated policy clauses?',
        options: [
          'Use formal tone',
          'Answer strictly from quoted source clauses; state "Not found in source" when unsupported',
          'Write at least 800 words',
          'Avoid mentioning sources',
        ],
        correct: 1,
        explanation: 'Extractive quotes + abstention permission anchor outputs in verifiable evidence.',
        points: 2,
      },
      {
        prompt: 'A developer pastes a live database password inside an AI chat prompt. Correct immediate action:',
        options: [
          'Say "please forget that password"',
          'Rotate/revoke the compromised credential immediately and sanitize future snippets',
          'Delete browser bookmarks only',
          'Ignore it if the chat looks private',
        ],
        correct: 1,
        explanation: 'Exposed secrets must be treated as compromised and rotated immediately.',
        points: 2,
      },
      {
        prompt: 'Why test prompt revisions against a fixed 20-case Golden Test Set containing edge cases?',
        options: [
          'To measure hallucinations and catch silent regressions before rollout',
          'To generate longer PDFs',
          'To avoid needing human owners',
          'To eliminate backups',
        ],
        correct: 0,
        explanation: 'Systematic evaluation beats anecdotal one-off checks.',
        points: 2,
      },
      {
        prompt: 'Which risk arises when untrusted customer emails are concatenated straight into an instruction prompt?',
        options: ['Division by zero', 'Prompt injection attempting to hijack instructions', 'Disk fragmentation', 'File compression'],
        correct: 1,
        explanation: 'Untrusted content must be clearly delimited and validated before triggering any action.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Pseudonymizing PII locally before approved drafting lowers confidentiality exposure.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Replacing real identifiers minimizes unnecessary data disclosure.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Confident, polished writing confirms a language model verified the cited DOI exists.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Never equate fluency with factual verification.',
        points: 1,
      },
    ],
  }),

  // MCOO18: AGR-603
  buildCatalogCourse({
    index: 18,
    courseNumber: 'MCOO18',
    trackCode: 'AGR-603',
    title: 'Agribusiness Costing & Route-to-Market',
    category: 'Agribusiness',
    difficulty: 'intermediate',
    durationWeeks: 6,
    priceZmw: 125,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Design profitable agro-value chains end-to-end: full activity-based costing, cold-chain economics, aggregation hubs, wholesale vs retail route-to-market, trade credit, and shrink control.',
    checkpointTitle: 'AGR-603 Mid-Term Costing & Logistics Exam',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'A 10-ton truck costs ZMW 9,000 per round trip. If packed at only 60% capacity (6 tons), freight cost per kg rises from ZMW 0.90 to:',
        options: ['ZMW 1.10/kg', 'ZMW 1.25/kg', 'ZMW 1.50/kg', 'ZMW 1.80/kg'],
        correct: 2,
        explanation: '`9,000 / 6,000 kg = ZMW 1.50/kg` — a 67% jump in unit haulage cost!',
        points: 2,
      },
      {
        prompt: 'An agro-processor buys milk at ZMW 8/L, incurs ZMW 3/L processing + packaging, 5% yield loss, and sells wholesale at ZMW 13/L. What is unit margin per purchased liter equivalent?',
        options: ['ZMW 1.35', 'ZMW 2.00', 'ZMW 3.10', 'ZMW 4.00'],
        correct: 0,
        explanation: 'Revenue per L bought = `0.95 × 13 = 12.35`; Cost = `8 + 3 = 11.00`; Margin = `ZMW 1.35/L`.',
        points: 2,
      },
      {
        prompt: 'Which distribution model balances market reach with lower fixed fleet overhead for small agro-brands?',
        options: [
          'Owning empty refrigerated trucks in every town immediately',
          'Regional aggregation depots paired with contracted distributors and load consolidation',
          'Selling exclusively at zero-margin auctions',
          'Ignoring minimum order quantities',
        ],
        correct: 1,
        explanation: 'Consolidating loads raises truck fill rates while avoiding heavy idle fixed assets.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Offering 60-day supermarket credit terms without factoring financing cost can erase thin food-distribution margins.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Delayed cash receipts tie up working capital and raise interest/default exposure.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Activity-Based Costing Across Farm-to-Shelf',
        week: 1,
        content:
          'Simple crop budgets stop at the farm gate. Full **Route-to-Market Costing** traces every kwacha from production through sorting, grading, washing, packaging, cooling, aggregation fees, haulage, market levies, distributor margin, retailer slotting fees, and spoilage.\n\nBuild a **Margin Waterfall** from Consumer Retail Price backwards down to Farm-Gate Price so you see exactly which stage captures value and where cost leaks.',
        keyTakeaways:
          'Map the complete farm-to-shelf margin waterfall—never skip packaging, levies, shrink, or trade discounts.',
        quizPrompt: 'List five cost layers sitting between Farm-Gate Price and Urban Supermarket Shelf Price.',
        quizRubric: 'Crates/packaging, sorting/cooling, haulage & loading, market/council levies, shrink/returns, distributor margin, retail markup/VAT.',
        quizQuestions: [
          {
            prompt: 'Why build a backwards margin waterfall from consumer retail price?',
            options: [
              'To inflate shelf prices blindly',
              'To reveal every intermediary fee and verify whether your product remains price-competitive at shelf',
              'To hide haulage fees',
              'To eliminate grading',
            ],
            correct: 1,
            explanation: 'Working backward ensures distributor and retail margins still leave positive producer profit.',
          },
          {
            prompt: 'Which activity cost is commonly misallocated evenly across products despite varying dramatically by SKU?',
            options: ['Fixed land tax', 'Cold-chain storage and fragile-crate handling', 'Company logo fee', 'Internet bill'],
            correct: 1,
            explanation: 'Perishables consume far more cooling energy and handling than dry grains.',
          },
          {
            type: 'true_false',
            prompt: 'Supermarket promotional rebates and return allowances reduce effective net selling price.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Track gross invoice price vs. net realized price after trade allowances.',
          },
        ],
      },
      {
        title: 'Freight Economics, Load Factor & Backhaul Optimization',
        week: 2,
        content:
          'Logistics cost per unit drops sharply with **Load Factor (`actual tons / truck capacity`)**: half-full trucks double per-kg freight! Reduce deadhead empty returns by partnering on **backhaul cargo** (carrying inputs/fertilizer back to farming districts after dropping produce in the city).\n\nEnforce **Minimum Order Quantities (MOQs)** on delivery routes so small distant drops never consume more fuel than gross margin earned.',
        keyTakeaways:
          'Measure freight in ZMW per delivered *marketable kg*. Enforce MOQs and explore backhaul pairs to cut deadhead costs.',
        quizPrompt: 'A ZMW 4,000 route drops 1,000 kg across 10 shops vs. 4,000 kg to one hub. Compare unit freight.',
        quizRubric: '`ZMW 4.00/kg` vs. `ZMW 1.00/kg` (4x cheaper through consolidation!).',
        quizQuestions: [
          {
            prompt: 'What is a "backhaul" in agricultural transport?',
            options: [
              'Driving back completely empty after city delivery',
              'Booking paying return freight (e.g., farm inputs or retail goods) on the return leg',
              'Double-counting mileage logs',
              'Discarding damaged produce roadside',
            ],
            correct: 1,
            explanation: 'Monetizing the return leg shares fixed fuel and driver expenses.',
          },
          {
            prompt: 'Why enforce Minimum Order Quantities (MOQs) on direct delivery routes?',
            options: [
              'To annoy loyal customers',
              'To ensure each delivery stop earns enough gross margin to exceed drop-off fuel and labor cost',
              'To slow down billing',
              'To increase spoilage',
            ],
            correct: 1,
            explanation: 'Unprofitable micro-drops silently erode route profitability.',
          },
          {
            type: 'true_false',
            prompt: 'Rigid stackable crates reduce transit crushing losses enough to offset higher return-crate logistics on high-value produce.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Compare net saved marketable kg against crate rental/wash cost.',
          },
        ],
      },
      {
        title: 'Cold-Chain & Post-Harvest Loss Economics',
        week: 3,
        content:
          'Evaluate cold-storage or solar-cooling investments using **Avoided Shrink ROI**: `Annual Value of Saved Kilograms + Quality Price Premium - (Power + Maintenance + Depreciation + Operator Cost)`.\n\nBreak-even utilization matters enormously: a cold room sitting 25% full often costs more per kg stored than the shrink it prevents. Combine precooling quickly after harvest with scheduled dispatch—never put field-hot spoiled fruit into cold storage expecting recovery.',
        keyTakeaways:
          'Fund cold-chain capacity only where utilization and saved-shrink value beat full annual operating cost.',
        quizPrompt: 'A cold room costs ZMW 60,000/yr to run and cuts shrink from 25% to 5% on 40 tons worth ZMW 10/kg. Is it profitable?',
        quizRubric: 'Saved volume = `20% × 40,000 = 8,000 kg`; Value saved = `ZMW 80,000`; Net gain = **`+ZMW 20,000/yr`** (yes!).',
        quizQuestions: [
          {
            prompt: 'What is the primary financial driver determining whether a solar cold room pays back?',
            options: ['Paint color', 'Consistent year-round utilization and value of avoided shrink/grade downgrades', 'Brochure length', 'Number of padlocks'],
            correct: 1,
            explanation: 'High idle months leave fixed capital and depreciation uncovered.',
          },
          {
            prompt: 'Rapid field precooling directly after harvest matters because:',
            options: [
              'It adds water weight fraudulently',
              'It removes field heat immediately, slowing respiration and doubling shelf life',
              'It replaces grading',
              'It eliminates transport distance',
            ],
            correct: 1,
            explanation: 'Field heat accelerates decay exponentially within the first few hours.',
          },
          {
            type: 'true_false',
            prompt: 'Placing already bruised or rotting crates into cold storage reverses spoilage.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Sort damaged stock out early so decay does not spread across healthy crates.',
          },
        ],
      },
      {
        title: 'Channel Selection: Direct, Wholesale, Modern Trade & Export',
        week: 4,
        content:
          'Every channel trades **price, volume, payment speed, and strictness**:\n- **Open Wholesale Markets**: fast cash, low spec barriers, high price volatility.\n- **Modern Trade / Supermarkets**: steady volume and branding, strict cold-chain/labeling specs, returns/rebates, 30–60 day payment terms.\n- **Institutional / Horeca**: predictable weekly contracts, quality consistency, credit vetting.\n- **Export**: top unit prices, rigorous phytosanitary & traceability audits, FX risk.',
        keyTakeaways:
          'Balance channel portfolios—pair high-margin steady buyers with fast-cash channels to protect working capital.',
        quizPrompt: 'Compare Open Wholesale vs. Supermarket channel on payment speed, volume predictability, and spec strictness.',
        quizRubric: 'Wholesale = fast cash, volatile price, loose spec. Supermarket = slow payment (30–60d), stable volume, strict grading/labeling/rebates.',
        quizQuestions: [
          {
            prompt: 'Which hidden cost makes supermarket contracts trickier for cash-strapped SMEs?',
            options: [
              'Instant cash pickup at farm gate',
              '30–60 day payment delays, shelf rebates, and strict return/reject penalties',
              'Zero packaging requirements',
              'Lower volume expectations',
            ],
            correct: 1,
            explanation: 'Working capital must bridge delayed payments alongside compliance deductions.',
          },
          {
            prompt: 'Why diversify sales across at least two complementary channels?',
            options: [
              'To duplicate admin paperwork',
              'To reduce buyer concentration risk and optimize Grade A vs Grade B product placement',
              'To increase truck fuel burn',
              'To skip food safety checks',
            ],
            correct: 1,
            explanation: 'Multi-channel allocation monetizes lower grades without cannibalizing premium retail.',
          },
          {
            type: 'true_false',
            prompt: 'Food-safety traceability records and batch labels are essential for institutional and export buyers.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Traceability isolates recall risks rapidly and satisfies regulatory audits.',
          },
        ],
      },
      {
        title: 'Trade Credit, Pricing Strategy & Working Capital Rules',
        week: 5,
        content:
          'Price above full delivered cost PLUS target return using **Cost-Plus**, **Market-Benchmarked**, and **Value-Based** checks. Guard against margin destruction from careless discounting: if gross margin is 25%, a **10% price cut requires a 67% surge in unit volume** just to earn the same gross profit kwacha!\n\nSet strict distributor credit policies: signed credit limits, aged AR alerts at 15/30/45 days, early-payment discounts (`2/10 Net 30`) only when cheaper than borrowing cost.',
        keyTakeaways:
          'Always compute required volume lift before approving discounts. Enforce strict aged credit limits on distributors.',
        quizPrompt: 'At 25% gross margin, price drops by 10% (new margin = 15% of original price). How much extra volume breaks even?',
        quizRubric: '`(25 / 15) - 1 = +66.7%` extra volume needed just to hold gross profit flat!',
        quizQuestions: [
          {
            prompt: 'A product sells at ZMW 100 with ZMW 75 variable cost (ZMW 25 margin). Cutting price 10% to ZMW 90 leaves ZMW 15 margin. Volume must grow by:',
            options: ['10%', '25%', '66.7%', '100%'],
            correct: 2,
            explanation: '`25 / 15 = 1.667` -> `+66.7%` volume just to preserve original gross profit.',
          },
          {
            prompt: 'What does `2/10 Net 30` mean on a distributor invoice?',
            options: [
              '20% discount for 30 days',
              '2% discount if paid within 10 days; otherwise full balance due in 30 days',
              '2 monthly installments over 10 months',
              '10% penalty after 2 days',
            ],
            correct: 1,
            explanation: 'Early-pay discounts speed cash inflow when cheaper than overdraft financing.',
          },
          {
            type: 'true_false',
            prompt: 'Cutting prices blindly in thin-margin agribusinesses routinely grows profit without volume discipline.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Small percentage price drops consume huge shares of thin unit margin.',
          },
        ],
      },
      {
        title: 'Route KPI Dashboards & Seasonal Supply Contracts',
        week: 6,
        content:
          'Monitor five core route-to-market KPIs weekly: **OTIF (`On-Time In-Full %`)**, **Transit Shrink %**, **Freight Cost per Marketable kg**, **Drop Density / Avg Order Value**, and **DSO (Days Sales Outstanding)**.\n\nBack reliable market demand with fair **outgrower/supply contracts** specifying planting schedules, seed/input recovery formulas, objective moisture/grade pricing grids, and staggered harvest windows so factories run steadily without oversupply gluts.',
        keyTakeaways:
          'Manage routes via OTIF, shrink %, freight/kg, and DSO. Align farmer planting calendars directly to off-take schedules.',
        quizPrompt: 'Which two metrics reveal both logistics reliability and payment health across key buyers?',
        quizRubric: 'OTIF % (delivery performance) and DSO (collection speed).',
        quizQuestions: [
          {
            prompt: 'What does OTIF measure in agro-supply execution?',
            options: [
              'Office telephone expenses',
              'Percentage of orders delivered both On-Time and In-Full meeting spec',
              'Annual fertilizer subsidies',
              'Warehouse electricity only',
            ],
            correct: 1,
            explanation: 'Supermarkets and processors penalize suppliers who miss delivery windows or short-ship quantities.',
          },
          {
            prompt: 'Why stagger farmer planting schedules under an offtake contract?',
            options: [
              'To complicate harvest logistics',
              'To match steady weekly buyer demand and prevent processing bottlenecks or gluts',
              'To delay seed sales',
              'To increase spoilage',
            ],
            correct: 1,
            explanation: 'Staggered supply keeps plants utilized and protects prices from simultaneous gluts.',
          },
          {
            type: 'true_false',
            prompt: 'Objective moisture and grading clauses in supplier contracts reduce payment disputes at intake.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Transparent measurable standards foster long-term supplier trust.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'A truck round-trip costs ZMW 12,000 for 10-ton capacity. At 50% load factor (5 tons), freight per kg is:',
        options: ['ZMW 1.20/kg', 'ZMW 1.80/kg', 'ZMW 2.40/kg', 'ZMW 3.00/kg'],
        correct: 2,
        explanation: '`12,000 / 5,000 kg = ZMW 2.40/kg`.',
        points: 2,
      },
      {
        prompt: 'Product sells at ZMW 50 with ZMW 30 variable cost (ZMW 20 margin). A 10% price cut (to ZMW 45) requires volume to rise by:',
        options: ['10%', '20%', '33.3%', '50%'],
        correct: 2,
        explanation: 'New margin = `15`; `20 / 15 = 1.333` -> `+33.3%` volume required just to stay even.',
        points: 2,
      },
      {
        prompt: 'A cold room costs ZMW 50,000/yr and prevents 6,000 kg of spoilage valued at ZMW 10/kg. Net annual benefit is:',
        options: ['-ZMW 10,000', 'ZMW 0', '+ZMW 10,000', '+ZMW 60,000'],
        correct: 2,
        explanation: 'Saved value `60,000` minus cost `50,000` = `+ZMW 10,000/yr`.',
        points: 2,
      },
      {
        prompt: 'Which strategy specifically lowers empty return trips ("deadhead miles") on rural-to-urban routes?',
        options: ['Lowering crate height', 'Backhaul load matching (e.g., carrying farm inputs back)', 'Removing MOQs', 'Extending buyer credit to 90 days'],
        correct: 1,
        explanation: 'Paid backhaul cargo offsets round-trip fuel and driver expense.',
        points: 2,
      },
      {
        prompt: 'An agro-wholesaler has 100% revenue from one supermarket paying Net 60. Largest strategic vulnerability:',
        options: ['Low paperwork', 'Extreme buyer concentration and working-capital liquidity squeeze', 'Too fast cash flow', 'Excess diversification'],
        correct: 1,
        explanation: 'Losing one buyer or a payment delay threatens solvency immediately.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'OTIF tracks whether shipments arrived both on schedule and in the full ordered quantity.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'High OTIF protects shelf presence and contract renewals.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Supermarket promotional rebates can be ignored when calculating producer net margin.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Rebates, returns, and slotting deductions directly reduce realized net revenue.',
        points: 1,
      },
    ],
  }),

  // MCOO19: POL-604
  buildCatalogCourse({
    index: 19,
    courseNumber: 'MCOO19',
    trackCode: 'POL-604',
    title: 'NGO Operations Grants & Compliance',
    category: 'Policy & M&E',
    difficulty: 'intermediate',
    durationWeeks: 6,
    priceZmw: 125,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Manage donor-funded grant lifecycles accurately: allowability rules, fund accounting, cost allocation, procurement thresholds, sub-recipient due diligence, and audit readiness.',
    checkpointTitle: 'POL-604 Mid-Term Grant Compliance Exam',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'Which three criteria govern whether a cost is eligible ("allowable") on most institutional donor grants?',
        options: [
          'Expensive, urgent, and cash-paid',
          'Allowable under grant terms, Allocable to the project, and Reasonable/documented with receipts',
          'Approved verbally, shared evenly, and unbudgeted',
          'Paid prior to award start without authorization',
        ],
        correct: 1,
        explanation: 'Allowable, Allocable, and Reasonable (plus timely and properly documented) form the core compliance test.',
        points: 2,
      },
      {
        prompt: 'Using Grant A funds temporarily to cover an unrelated Grant B payroll gap violates:',
        options: ['Email etiquette', 'Restricted fund segregation / ring-fencing rules', 'Office hours', 'Printing policy'],
        correct: 1,
        explanation: 'Restricted donor grants cannot cross-subsidize other projects without explicit written waiver.',
        points: 2,
      },
      {
        prompt: 'Splitting one ZMW 90,000 purchase into three ZMW 30,000 POs to stay under a ZMW 50,000 tender threshold is called:',
        options: ['Smart budgeting', 'Bid splitting (a serious procurement compliance violation)', 'Value engineering', 'Batch optimization'],
        correct: 1,
        explanation: 'Artificially splitting orders to bypass competitive quotes triggers audit disallowances.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Staff charging 100% of salary to one grant while spending 30% time on other projects fails timesheet/effort verification audits.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Payroll allocations must match actual documented time/effort records.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Grant Agreement Review & Award Kickoff Controls',
        week: 1,
        content:
          'Before spending a single kwacha, hold an **Award Kickoff Review** parsing every binding clause: eligible period of performance (start/end dates), prohibited/unallowable expenses (alcohol, fines, late fees, unapproved land/vehicles), budget-line flexibility thresholds (often `±10%`), reporting deadlines, and branding/acknowledgment mandates.\n\nBuild a 1-page **Grant Quick-Reference Card** shared with Finance, Procurement, and Program Leads.',
        keyTakeaways:
          'Map start/end dates, budget realignment caps, and unallowable costs before expenditures begin.',
        quizPrompt: 'Name three expenses commonly disallowed across institutional donor agreements.',
        quizRubric: 'Entertainment/alcohol, fines/penalties, costs incurred outside the award period, undocumented cash payments, or unapproved capital assets.',
        quizQuestions: [
          {
            prompt: 'Incurring expenses two weeks before the signed grant start date without pre-award approval creates:',
            options: ['Automatic bonus funding', 'Unallowable/questioned costs requiring unrestricted own-fund coverage', 'Faster closeout', 'Zero audit impact'],
            correct: 1,
            explanation: 'Costs must fall strictly within the authorized period of performance.',
          },
          {
            prompt: 'What does a `±10%` budget flexibility clause typically permit?',
            options: [
              'Spending 10% over total award ceiling',
              'Reallocating up to 10% between existing approved budget lines without prior written modification',
              'Skipping receipts under 10%',
              'Keeping 10% unspent as profit',
            ],
            correct: 1,
            explanation: 'Larger line shifts require formal written donor budget modification approval beforehand.',
          },
          {
            type: 'true_false',
            prompt: 'Reading only the narrative proposal without reviewing special donor terms leaves organizations exposed to disallowances.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Binding contractual clauses govern compliance, audits, and cost eligibility.',
          },
        ],
      },
      {
        title: 'Fund Accounting, Restricted Codes & Timesheets',
        week: 2,
        content:
          'Tag every accounting transaction with both **Natural Account** (Salaries, Travel, Supplies) AND **Fund/Project Dimension** (`GRANT-A`, `UNRESTRICTED`). Never commingle restricted cash balances silently inside a single unsegmented ledger.\n\nAllocate **shared personnel** using contemporaneous signed **timesheets / level-of-effort (LOE)** reports reflecting actual work performed—not wishful budgeted splits. Allocate shared rent/utilities via a consistent, documented basis (headcount or floor square meters).',
        keyTakeaways:
          'Tag every journal with a restricted Fund/Grant code. Support shared payroll strictly with signed actual effort records.',
        quizPrompt: 'Explain a defensible basis for allocating monthly office rent across three active grants.',
        quizRubric: 'Proportional floor area occupied or actual FTE staff headcount per grant, reviewed semi-annually and documented in a cost allocation policy.',
        quizQuestions: [
          {
            prompt: 'A finance officer allocates 40% of office rent to Grant A and 60% to Grant B based on written square-meter usage. This satisfies:',
            options: ['Arbitrary guessing', 'Consistent, documented allocability under shared cost allocation policy', 'Bid splitting', 'Double dipping'],
            correct: 1,
            explanation: 'Objective equitable bases stand up to external donor audits.',
          },
          {
            prompt: '"Double-dipping" in grant accounting refers to:',
            options: [
              'Running two workshops in one week',
              'Charging the exact same expense or 100% of one invoice to two different donors simultaneously',
              'Requesting two quotes',
              'Backing up files twice',
            ],
            correct: 1,
            explanation: 'Charging >100% of any cost across funders is fraudulent and causes clawbacks.',
          },
          {
            type: 'true_false',
            prompt: 'Contemporaneous signed timesheets prove staff costs charged match actual hours delivered to each grant.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Unsigned or after-the-fact reconstructed percentages are frequently questioned in audits.',
          },
        ],
      },
      {
        title: 'Grant Procurement, Thresholds & Asset Registers',
        week: 3,
        content:
          'Apply the **stricter** rule whenever internal procurement policy and donor thresholds differ (e.g., micro-purchase vs. 3 written quotes vs. open public tender). Prohibit **bid splitting** strictly.\n\nTrack every durable asset above the capitalization threshold (laptops, vehicles, generators) inside a **Grant Asset Register** recording serial number, grant ID, purchase cost, location, custodian, condition, and disposition approval at grant closeout.',
        keyTakeaways:
          'Follow the stricter of internal vs. donor rules. Never split POs to dodge quotes, and tag every donor-funded asset.',
        quizPrompt: 'Internal policy requires 3 quotes over ZMW 20,000; donor requires 3 quotes over ZMW 10,000. Which applies at ZMW 15,000?',
        quizRubric: 'ZMW 10,000 donor threshold applies (always follow the stricter requirement).',
        quizQuestions: [
          {
            prompt: 'When an organization’s internal policy conflicts with a stricter donor procurement rule, which rule governs?',
            options: ['The looser rule', 'The stricter rule', 'Whichever is faster', 'Staff preference'],
            correct: 1,
            explanation: 'Compliance requires meeting the highest applicable standard.',
          },
          {
            prompt: 'What must happen to grant-funded laptops at award closeout?',
            options: [
              'Staff automatically keep them privately',
              'Follow written donor disposition instructions (transfer, auction, or retain with approval)',
              'Throw away serial logs',
              'Delete from the register silently',
            ],
            correct: 1,
            explanation: 'Title and disposition of grant assets belong strictly to donor agreement terms.',
          },
          {
            type: 'true_false',
            prompt: 'Documenting why a sole-source purchase was necessary BEFORE placing the order satisfies exception rules only when authorized.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Retroactive sole-source memos rarely survive audit scrutiny.',
          },
        ],
      },
      {
        title: 'Sub-Recipient Due Diligence & Liquidations',
        week: 4,
        content:
          'Passing funds to a downstream partner (**sub-recipient**) never transfers compliance liability—the **prime recipient remains 100% accountable** to the donor! Run a pre-award **Risk Assessment** evaluating financial controls, registration, bank signatories, and prior audits.\n\nTie tranche disbursements to **milestone/liquidation verification**: release Tranche 2 only after auditing Tranche 1 bank statements, original invoices, and activity proofs—never send 100% upfront blindly.',
        keyTakeaways:
          'Prime recipients remain legally liable for sub-grant misuse. Disburse in verified tranches tied to clean liquidations.',
        quizPrompt: 'List three controls checked during a sub-recipient pre-award capacity assessment.',
        quizRubric: 'Legal registration & tax status, dual bank signatories & segregated accounting, procurement policy, prior external audit opinions, and safeguarding policy.',
        quizQuestions: [
          {
            prompt: 'If a sub-recipient fails to document ZMW 80,000 properly, who owes the donor repayment?',
            options: ['Only the sub-recipient', 'The prime recipient remains directly liable to the donor under the prime agreement', 'Nobody', 'The external auditor'],
            correct: 1,
            explanation: 'Prime accountability flows downward through sub-agreements; donors hold the prime responsible.',
          },
          {
            prompt: 'Which disbursement structure minimizes fraud and unliquidated advance balances?',
            options: [
              '100% lump-sum wire on Day 1',
              'Staged tranches released only after prior tranche receipts and milestones pass review',
              'Personal cash handoffs',
              'Unmonitored monthly transfers',
            ],
            correct: 1,
            explanation: 'Tranche gating limits maximum exposure at any point in time.',
          },
          {
            type: 'true_false',
            prompt: 'A vendor hired purely to deliver catering services at a market rate is typically a contractor/vendor, not a sub-recipient.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Sub-recipients execute programmatic objectives and face flow-down compliance rules; commercial vendors deliver goods/services.',
          },
        ],
      },
      {
        title: 'Financial Reporting, Burn-Rate & Variance Narratives',
        week: 5,
        content:
          'Reconcile every **Donor Financial Report** directly to the General Ledger trial balance—zero hidden offline Excel overrides. Monitor **Monthly Burn Rate** (`Actual Spend / Remaining Months`) to catch **underspending** (risk of losing unspent balance or rushed poor-quality Q4 spending) and **overspending** early.\n\nPair every significant line variance with a concise operational explanation and request written **No-Cost Extensions (NCE)** 60–90 days before end dates if delays justify completion extra time.',
        keyTakeaways:
          'Tie every donor report straight to the GL. Request budget realignments or No-Cost Extensions months ahead of expiration.',
        quizPrompt: 'Why is severe *underspending* (e.g., 35% spent with 3 months left) dangerous for grant compliance?',
        quizRubric: 'Triggers rushed low-value last-minute spending, procurement shortcuts, missed targets, or return of unspent funds.',
        quizQuestions: [
          {
            prompt: 'What does a No-Cost Extension (NCE) request change?',
            options: [
              'Increases total award cash ceiling',
              'Extends the project end date to complete remaining activities without extra donor funding',
              'Removes reporting obligations',
              'Waives receipt audits',
            ],
            correct: 1,
            explanation: 'NCEs give extra time to utilize already-awarded funds properly.',
          },
          {
            prompt: 'Before submitting a quarterly donor financial report, the totals must reconcile directly to:',
            options: ['Rough manager estimates', 'The General Ledger trial balance tagged by grant fund code', 'Last quarter’s PDF', 'Draft purchase requests'],
            correct: 1,
            explanation: 'GL tie-outs ensure external auditors reach identical numbers immediately.',
          },
          {
            type: 'true_false',
            prompt: 'Waiting until 3 days before grant expiry to request a No-Cost Extension risks rejection and disallowed post-expiry spend.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Submit extension requests 60–90 days early with justified workplans.',
          },
        ],
      },
      {
        title: 'Audit Files, Safeguarding & Grant Closeout',
        week: 6,
        content:
          'Maintain a **digital voucher pack** per payment (`Voucher -> Request -> Quotes/Bid Eval -> PO -> GRN/Attendance -> Invoice -> Bank Proof`) indexed cleanly so any auditor pulls complete proof in 60 seconds.\n\nEnforce zero-tolerance **Safeguarding & Whistleblower** channels alongside Anti-Fraud policies. At **Closeout** (typically 60–90 days post-end), settle final payables, liquidate advances, dispose assets per written approval, return unspent interest/cash if required, and archive full records for the mandated retention window (often 5–7 years).',
        keyTakeaways:
          'Complete voucher packs cut audit stress dramatically. Archive closeout files for the full donor retention window.',
        quizPrompt: 'List the exact documents inside a complete "audit-ready payment voucher pack."',
        quizRubric: 'Approved requisition, 3 quotes/bid matrix (if threshold met), PO, delivery note/attendance sheet, invoice, tax receipt, and bank transfer confirmation.',
        quizQuestions: [
          {
            prompt: 'Why retain complete grant vouchers for 5–7 years after closeout?',
            options: [
              'Habit only',
              'Donors retain legal rights to conduct retrospective audits or clawbacks years after closeout',
              'Software cannot delete old files',
              'To inflate folder sizes',
            ],
            correct: 1,
            explanation: 'Premature destruction of records converts verified spend into disallowed costs during later audits.',
          },
          {
            prompt: 'What protects whistleblowers reporting suspected procurement kickbacks or safeguarding abuse?',
            options: [
              'Forcing reports through the suspected manager',
              'Confidential, independent reporting channels with strict non-retaliation policy',
              'Ignoring anonymous tips',
              'Publicizing complaints on group chat',
            ],
            correct: 1,
            explanation: 'Independent safe channels surface fraud and misconduct early.',
          },
          {
            type: 'true_false',
            prompt: 'Unliquidated staff travel advances remaining open at grant closeout can become disallowed costs.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Clear all advances with verified receipts or recover cash before final closeout.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Purchasing three identical batches of ZMW 28,000 laptops on the same day to evade a ZMW 50,000 open-bid rule is:',
        options: ['Efficient ordering', 'Prohibited bid splitting', 'Sole-source exemption', 'Cash pooling'],
        correct: 1,
        explanation: 'Order splitting to bypass competitive thresholds violates donor procurement rules.',
        points: 2,
      },
      {
        prompt: 'What is the prime recipient’s responsibility if a sub-recipient misplaces receipts for ZMW 50,000?',
        options: [
          'Zero liability',
          'Full financial accountability to the donor to resolve or repay disallowed costs',
          'Blame the bank',
          'Move the loss to Grant C',
        ],
        correct: 1,
        explanation: 'Prime recipients carry legal accountability for downstream sub-recipient compliance.',
        points: 2,
      },
      {
        prompt: 'Which documentation supports charging 50% of a program manager’s salary to Grant X and 50% to Grant Y?',
        options: ['Verbal promise', 'Signed contemporaneous timesheets / LOE records matching actual work', 'Arbitrary year-end guess', 'Invoice total only'],
        correct: 1,
        explanation: 'Effort documentation ties payroll cleanly to actual restricted activities.',
        points: 2,
      },
      {
        prompt: 'Charging the exact same venue invoice to two separate donors for reimbursement is:',
        options: ['Cost-sharing', 'Double-dipping (prohibited fraud)', 'No-cost extension', 'Contingency funding'],
        correct: 1,
        explanation: 'Never recover >100% of an incurred expense across funders.',
        points: 2,
      },
      {
        prompt: 'When internal and donor procurement thresholds differ, which applies?',
        options: ['Internal always', 'Whichever is stricter', 'Whichever is cheaper', 'Neither under emergency'],
        correct: 1,
        explanation: 'Always satisfy the most stringent applicable threshold.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Restricted donor cash may be borrowed internally to bridge payroll on an unrelated grant without donor consent.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Commingling or cross-subsidizing restricted funds violates grant agreements.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Archiving complete digital voucher packs for 5–7 years defends against retrospective donor audits.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Retention periods extend well past operational project closeout.',
        points: 1,
      },
    ],
  }),

  // MCOO20: DAT-605
  buildCatalogCourse({
    index: 20,
    courseNumber: 'MCOO20',
    trackCode: 'DAT-605',
    title: 'SQL Warehousing & BI Pipelines',
    category: 'Data & Analytics',
    difficulty: 'intermediate',
    durationWeeks: 6,
    priceZmw: 130,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Design production analytical warehouses using medallion layers (bronze/silver/gold), window functions, incremental loads, SCD Type 2 history, data quality tests, and query tuning.',
    checkpointTitle: 'DAT-605 Mid-Term Warehousing & Windows Exam',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'Which window function assigns unique sequential ranks (`1, 2, 3...`) even when rows tie on the sort metric?',
        options: ['RANK()', 'DENSE_RANK()', 'ROW_NUMBER()', 'NTILE(4)'],
        correct: 2,
        explanation: '`ROW_NUMBER()` guarantees strictly unique integers per partition—ideal for deduplication.',
        points: 2,
      },
      {
        prompt: 'What problem does Slowly Changing Dimension (SCD) Type 2 solve?',
        options: [
          'Compressing PNG logos',
          'Preserving full historical attribute changes (e.g., customer region before & after relocation) using `valid_from` / `valid_to` rows',
          'Dropping old fact records permanently',
          'Removing primary keys',
        ],
        correct: 1,
        explanation: 'SCD Type 2 lets historical facts stay accurate under the dimension state active at transaction time.',
        points: 2,
      },
      {
        prompt: 'In Medallion Architecture (`Bronze -> Silver -> Gold`), where do executive BI dashboards connect?',
        options: ['Raw JSON dumps in Bronze', 'Staging error logs', 'Curated business-grain dimensional marts in Gold', 'Database temp files'],
        correct: 2,
        explanation: 'Gold tables expose clean, tested, documented star-schema metrics aligned to KPI definitions.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'An idempotent SQL load pipeline produces the exact same final table state if rerun multiple times for the same date batch.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Idempotency prevents duplicate rows when scheduled jobs retry after failures.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'OLTP vs OLAP & Medallion Warehouse Layers',
        week: 1,
        content:
          'Production apps run on **OLTP** databases optimized for fast single-row inserts/updates. Analytical reporting belongs in **OLAP** schemas optimized for wide scans and aggregations so heavy BI queries never slow down customer checkouts.\n\nOrganize pipelines into three **Medallion Layers**: **Bronze** (raw append-only source mirrors), **Silver** (cleaned, typed, deduplicated conformed entities), and **Gold** (curated business-ready fact & dimension marts powering BI).',
        keyTakeaways:
          'Separate OLTP apps from OLAP analytics. Keep Bronze raw and immutable; enforce cleaning in Silver and KPI logic in Gold.',
        quizPrompt: 'Why keep Bronze tables untouched instead of overwriting typos directly in raw ingestion?',
        quizRubric: 'Preserves original source lineage so cleaning bugs in Silver/Gold can be fixed and replayed cleanly.',
        quizQuestions: [
          {
            prompt: 'Which layer holds untouched raw snapshots straight from source APIs or operational tables?',
            options: ['Gold', 'Silver', 'Bronze', 'Presentation'],
            correct: 2,
            explanation: 'Bronze stores exact raw history for replayability and audit trails.',
          },
          {
            prompt: 'Why avoid running heavy multi-year BI aggregations directly against a live checkout OLTP database?',
            options: [
              'OLTP forbids `SUM()`',
              'Heavy scan locks can degrade live customer transaction latency',
              'SQLite cannot read sums',
              'Numbers change alphabetically',
            ],
            correct: 1,
            explanation: 'Analytical replicas/warehouses shield production workloads.',
          },
          {
            type: 'true_false',
            prompt: 'Standardized KPI definitions belong in the Gold layer rather than rewritten differently inside every dashboard.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Central Gold metrics ensure Finance and Sales report identical revenue numbers.',
          },
        ],
      },
      {
        title: 'SQL Window Functions: Ranking, Lag/Lead & Rolling KPIs',
        week: 2,
        content:
          'Window functions compute metrics across related rows **without collapsing row count** like `GROUP BY`. Syntax: `func() OVER (PARTITION BY grp ORDER BY ts)`.\n\nMaster four essential patterns: **Deduplication** (`ROW_NUMBER() ... = 1`), **Period-over-Period Deltas** (`LAG(rev) OVER (ORDER BY month)`), **Running Totals** (`SUM(rev) OVER (ORDER BY day ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`), and **Rolling 7-Day Averages** (`ROWS BETWEEN 6 PRECEDING AND CURRENT ROW`).',
        keyTakeaways:
          'Use `ROW_NUMBER()` to deduplicate cleanly, `LAG()` for MoM/YoY deltas, and explicit `ROWS BETWEEN` frames for moving averages.',
        quizPrompt: 'Explain the difference between `RANK()` and `DENSE_RANK()` when two rows tie for 1st place.',
        quizRubric: '`RANK()` outputs `1, 1, 3` (skips 2). `DENSE_RANK()` outputs `1, 1, 2` (no gap).',
        quizQuestions: [
          {
            prompt: 'Which function pulls the prior month’s revenue onto the current month’s row for MoM growth math?',
            options: ['LEAD()', 'LAG()', 'FIRST_VALUE()', 'COUNT()'],
            correct: 1,
            explanation: '`LAG(col, 1)` reads the preceding row within the ordered window.',
          },
          {
            prompt: 'How do you filter rows where `ROW_NUMBER() = 1` in standard SQL?',
            options: [
              'Directly inside the same `WHERE` clause',
              'Inside an outer query or CTE (or `QUALIFY` where supported)',
              'Inside `GROUP BY`',
              'Inside `ORDER BY`',
            ],
            correct: 1,
            explanation: 'Window functions execute after `WHERE`, so wrap them in a CTE first.',
          },
          {
            type: 'true_false',
            prompt: 'Unlike `GROUP BY`, window functions preserve individual row granularity in the result set.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Every input row receives its computed window attribute alongside original columns.',
          },
        ],
      },
      {
        title: 'Dimensional Modeling & Slowly Changing Dimensions (SCD)',
        week: 3,
        content:
          'Decide deliberately how dimensions handle attribute updates: **SCD Type 1** overwrites old values (fixing typos), **SCD Type 2** closes the old row (`valid_to = today, is_current = false`) and inserts a new row (`valid_from = today, is_current = true`) preserving full point-in-time history, and **SCD Type 3** stores `current_val` + `previous_val` columns.\n\nUse immutable **surrogate keys** (`customer_sk`) inside warehouses rather than natural emails or names that change.',
        keyTakeaways:
          'Use SCD Type 2 when historical accuracy matters (territory, tier, price plan). Join facts via surrogate keys.',
        quizPrompt: 'A sales rep switches from North to South region on July 1. Why use SCD Type 2?',
        quizRubric: 'So January–June sales remain credited to North historically, while July+ sales credit South automatically.',
        quizQuestions: [
          {
            prompt: 'Which SCD type overwrites a misspelled city name without keeping history?',
            options: ['SCD Type 0', 'SCD Type 1', 'SCD Type 2', 'SCD Type 6'],
            correct: 1,
            explanation: 'Type 1 corrects values in place.',
          },
          {
            prompt: 'What columns characterize an SCD Type 2 dimension table?',
            options: [
              'Only `name` and `email`',
              'Surrogate key + natural key + `valid_from`, `valid_to`, and `is_current` flags',
              'JSON blob only',
              'Random row hash only',
            ],
            correct: 1,
            explanation: 'Effective date intervals map every fact row to the exact historical version active then.',
          },
          {
            type: 'true_false',
            prompt: 'Using surrogate integer keys shields warehouse joins from upstream natural-key changes or multi-system collisions.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Surrogate keys decouple analytical history from app-level identifiers.',
          },
        ],
      },
      {
        title: 'Incremental Loads, Watermarks & Idempotency',
        week: 4,
        content:
          'Full table rebuilds stop scaling once fact tables hit tens of millions of rows. Use **incremental loading** driven by a high-watermark column (`updated_at > last_success_ts - lookback_window`) paired with **upsert (`MERGE` / `INSERT ... ON CONFLICT DO UPDATE`)** or partition delete+insert.\n\nInclude a small **lookback overlap** (e.g., 24 hours) to catch late-arriving transactions, while keeping writes strictly **idempotent** so safe job retries never double-count rows.',
        keyTakeaways:
          'Design every ETL step to be safely rerunnable (idempotent). Add a lookback buffer to catch late-arriving rows.',
        quizPrompt: 'Why subtract a 2-hour or 24-hour buffer when reading `updated_at >= watermark`?',
        quizRubric: 'Captures in-flight transactions committed slightly after query start or clock skew; idempotent upsert deduplicates overlaps.',
        quizQuestions: [
          {
            prompt: 'Which write pattern guarantees rerunning yesterday’s load job never duplicates rows?',
            options: [
              'Blind `INSERT INTO` without keys',
              'Idempotent `MERGE` / `ON CONFLICT DO UPDATE` (or delete-by-partition-date then insert)',
              'Manual spreadsheet paste',
              'Appending random UUIDs',
            ],
            correct: 1,
            explanation: 'Replacing or upserting keyed batches makes retries completely safe.',
          },
          {
            prompt: 'Which source flaw breaks `updated_at` incremental deletes silently?',
            options: [
              'Upper-case column names',
              'Hard physical `DELETE` operations in OLTP that vanish before the next batch runs',
              'Too many indexes',
              'Fast SSD storage',
            ],
            correct: 1,
            explanation: 'Use soft-delete flags (`deleted_at`) or CDC logs so deletions propagate to warehouses.',
          },
          {
            type: 'true_false',
            prompt: 'Soft deletes (`is_deleted = true` or `deleted_at`) let incremental pipelines synchronize removed records reliably.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Hard deletes leave ghost records unless captured via CDC or periodic reconciliations.',
          },
        ],
      },
      {
        title: 'Automated Data Quality Tests & Freshness Contracts',
        week: 5,
        content:
          'Bake automated **circuit-breaker tests** straight into pipelines before Gold tables refresh dashboards: **Uniqueness** (no duplicate PKs), **Not Null** (no null keys/amounts), **Accepted Values** (status in allowed enum), **Referential Integrity** (zero orphan foreign keys), **Freshness** (max timestamp < 26 hours old), and **Volume Anomaly** (row count within expected band).\n\nQuarantine bad batches instead of publishing corrupted KPIs silently.',
        keyTakeaways:
          'Test PK uniqueness, nulls, accepted enums, referential integrity, and freshness automatically on every run.',
        quizPrompt: 'Which automated test immediately catches a sudden upstream API bug sending zero rows with HTTP 200?',
        quizRubric: 'Row-count volume threshold check / anomaly alert plus freshness SLA test.',
        quizQuestions: [
          {
            prompt: 'Which test stops duplicate `order_id` rows from inflating Gold revenue marts?',
            options: ['Font test', 'Primary-key uniqueness assertion', 'CSS lint', 'Compression check'],
            correct: 1,
            explanation: 'Failing uniqueness checks immediately halts downstream refresh before executives see doubled sums.',
          },
          {
            prompt: 'What does a Data Freshness test verify?',
            options: [
              'That charts use pastel colors',
              'That the newest ingested event timestamp meets the expected SLA lag window',
              'That passwords expired',
              'That SQL keywords are uppercase',
            ],
            correct: 1,
            explanation: 'Freshness alerts detect stalled schedulers immediately.',
          },
          {
            type: 'true_false',
            prompt: 'Quarantining failed records while alerting engineers is safer than silently overwriting dashboards with broken data.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Known slightly stale data is safer than confidently wrong numbers.',
          },
        ],
      },
      {
        title: 'Query Performance: Indexes, Partitioning & EXPLAIN',
        week: 6,
        content:
          'Diagnose slow queries using **`EXPLAIN ANALYZE`** rather than guessing. Watch for full sequential scans across billion-row tables, expensive hash spills to disk, and non-sargable predicates (`WHERE YEAR(order_date) = 2026` disables date indexes—rewrite as `order_date >= \'2026-01-01\' AND order_date < \'2027-01-01\'`).\n\nApply **date partitioning** to trim scanned partitions, add targeted **composite indexes** matching frequent `WHERE`/join keys, and pre-aggregate heavy daily summaries in materialized views.',
        keyTakeaways:
          'Keep filter columns unwrapped ("sargable") so indexes and partitions prune cleanly. Always inspect `EXPLAIN ANALYZE`.',
        quizPrompt: 'Rewrite `WHERE DATE(created_at) = \'2026-05-01\'` so PostgreSQL uses an index on `created_at`.',
        quizRubric: '`WHERE created_at >= \'2026-05-01\' AND created_at < \'2026-05-02\'`.',
        quizQuestions: [
          {
            prompt: 'Why is `WHERE EXTRACT(YEAR FROM order_date) = 2026` slower than a date-range predicate?',
            options: [
              'EXTRACT ignores leap years',
              'Wrapping the column in a function prevents standard B-tree index/partition pruning',
              'Ranges skip December',
              'Indexes forbid numbers',
            ],
            correct: 1,
            explanation: 'Sargable range comparisons allow direct index seeks and partition elimination.',
          },
          {
            prompt: 'Which SQL command shows actual execution steps, row estimates, and time spent per operator?',
            options: ['EXPLAIN ANALYZE', 'SELECT DISTINCT', 'TRUNCATE', 'GRANT'],
            correct: 0,
            explanation: '`EXPLAIN ANALYZE` reveals exact query planner bottlenecks.',
          },
          {
            type: 'true_false',
            prompt: 'Adding indexes on every single column speeds up write/insert pipelines unconditionally.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Every extra index consumes storage and adds maintenance overhead on writes.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Two sales reps tie at ZMW 50,000. Which function assigns `1, 1, 2` to top reps and the runner-up?',
        options: ['ROW_NUMBER()', 'RANK()', 'DENSE_RANK()', 'LAG()'],
        correct: 2,
        explanation: '`DENSE_RANK()` leaves no numeric gap after ties.',
        points: 2,
      },
      {
        prompt: 'To preserve historical customer tiers for prior-year invoices accurately, implement:',
        options: ['SCD Type 1 overwrite', 'SCD Type 2 with `valid_from`/`valid_to` dates', 'Truncate and reload', 'Delete duplicates randomly'],
        correct: 1,
        explanation: 'Type 2 tracks full attribute history across time intervals.',
        points: 2,
      },
      {
        prompt: 'Which Medallion layer serves governed star-schema KPI tables directly to executive BI tools?',
        options: ['Raw Bronze', 'Quarantine Log', 'Gold', 'Temp CSV'],
        correct: 2,
        explanation: 'Gold provides curated, tested, business-ready analytical marts.',
        points: 2,
      },
      {
        prompt: 'Which query predicate preserves B-tree index usage on `event_ts`?',
        options: [
          'WHERE YEAR(event_ts) = 2026',
          'WHERE event_ts >= \'2026-01-01\' AND event_ts < \'2027-01-01\'',
          'WHERE CAST(event_ts AS TEXT) LIKE \'2026%\'',
          'WHERE DATE(event_ts) BETWEEN \'2026-01-01\' AND \'2026-12-31\'',
        ],
        correct: 1,
        explanation: 'Unwrapped range filters are sargable and trigger index seeks directly.',
        points: 2,
      },
      {
        prompt: 'Rerunning a failed daily ETL batch must NOT duplicate revenue rows. Which design property guarantees this?',
        options: ['Volatility', 'Idempotency', 'Bidirectionality', 'Normalization'],
        correct: 1,
        explanation: 'Idempotent upsert or partition-replace operations stay safe across retries.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Automated uniqueness and freshness checks stop broken upstream feeds from silently corrupting Gold dashboards.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Circuit-breaker tests protect decision integrity.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Soft-delete columns make synchronizing deleted OLTP rows into warehouses harder than physical hard deletes.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Soft deletes leave explicit timestamped tombstones for incremental pipelines to consume.',
        points: 1,
      },
    ],
  }),
];

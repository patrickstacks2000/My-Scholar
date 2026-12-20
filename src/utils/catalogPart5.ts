import { buildCatalogCourse } from './catalogBuilder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const CATALOG_PART_5: ShortCourse[] = [
  // MCOO21: ACC-606
  buildCatalogCourse({
    index: 21,
    courseNumber: 'MCOO21',
    trackCode: 'ACC-606',
    title: 'Odoo ERP Ledgers & Audit Controls',
    category: 'Accounting & ERP',
    difficulty: 'intermediate',
    durationWeeks: 6,
    priceZmw: 135,
    assessmentPlan: '6 module quizzes + mid-term + final (75% 1 attempt)',
    summary:
      'Configure Odoo ERP accounting end-to-end: chart of accounts, journals, automated stock valuation, bank reconciliation models, analytic cost centers, lock dates, and internal audit trails.',
    checkpointTitle: 'ACC-606 Mid-Term Odoo Ledger & Controls Exam',
    checkpointKind: 'midterm',
    checkpointQuestions: [
      {
        prompt: 'In Odoo Inventory + Accounting, which setting creates automatic perpetual GL entries on every Goods Receipt and Delivery?',
        options: ['Manual valuation', 'Automated (Real-Time) Inventory Valuation', 'Draft invoicing', 'Chatter notes'],
        correct: 1,
        explanation: 'Automated valuation posts interim Stock Input/Output entries automatically on stock moves.',
        points: 2,
      },
      {
        prompt: 'Why should an Accountant NEVER delete a posted invoice in Odoo?',
        options: [
          'Deleted items turn purple',
          'Audit trails require reversing posted entries via Credit Notes / Reversal entries with sequential numbering intact',
          'Odoo deletes the whole database',
          'VAT rates reset to zero',
        ],
        correct: 1,
        explanation: 'Sequential immutable journal numbering protects tax and external audit compliance.',
        points: 2,
      },
      {
        prompt: 'Which Odoo feature stops staff from backdating invoices into a closed financial period?',
        options: ['Analytic tags', 'Accounting Lock Dates (Adviser & Tax/All Users)', 'Dark mode', 'Multi-currency display'],
        correct: 1,
        explanation: 'Lock dates enforce hard period cut-off controls directly at the ledger layer.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Using Stock Interim (Received/Delivered) clearing accounts exposes unbilled vendor receipts and uninvoiced deliveries cleanly at month-end.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Any non-zero clearing balance highlights timing differences needing accrual or billing follow-up.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Journals, Chart of Accounts & Fiscal Localization',
        week: 1,
        content:
          'Configure Odoo Accounting around clean **Journal separation**: Sales (`INV`), Purchases (`BILL`), Bank/Mobile Money (`BNK`), Cash (`CSH`), Inventory Valuation (`STJ`), and Miscellaneous (`MISC`).\n\nConfigure **Fiscal Positions** to map taxes and revenue/expense accounts automatically for domestic vs. zero-rated export vs. tax-exempt customers so invoice clerks never pick VAT codes manually by guess.',
        keyTakeaways:
          'Separate journals by transaction class and automate VAT mapping with Fiscal Positions.',
        quizPrompt: 'What problem do Fiscal Positions eliminate during sales invoicing?',
        quizRubric: 'Manual tax-rate errors across domestic, exempt, and export customers by mapping VAT rules automatically from customer profile.',
        quizQuestions: [
          {
            prompt: 'Which Odoo mechanism automatically switches 16% VAT to 0% export tax when invoicing an approved foreign customer?',
            options: ['Chatter message', 'Fiscal Position tax mapping', 'Manual price overwrite', 'Journal tag color'],
            correct: 1,
            explanation: 'Fiscal Positions remap taxes and accounts deterministically based on partner rules.',
          },
          {
            prompt: 'Why maintain separate journals for Bank, Cash, Sales, and Miscellaneous adjustments?',
            options: [
              'Longer dropdown menus',
              'Clear audit trails, sequential numbering, and restricted user posting rights per workflow',
              'Higher software speed only',
              'Required by Excel imports',
            ],
            correct: 1,
            explanation: 'Segregated journals simplify review and control who may post manual adjustments.',
          },
          {
            type: 'true_false',
            prompt: 'Marking a GL account as "Allow Reconciliation" enables matching open customer invoices or clearing lines against settlements.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'AR, AP, and interim clearing accounts require reconciliation flags.',
          },
        ],
      },
      {
        title: 'Order-to-Cash & Procure-to-Pay Workflows',
        week: 2,
        content:
          'Enforce end-to-end ERP linkage: **Sales Order -> Delivery Order -> Customer Invoice -> Bank Receipt**, and **Purchase Order -> Receipt (GRN) -> Vendor Bill -> Payment**.\n\nEnable **3-Way Matching (`Bill Control: On Received Quantities`)** so Vendor Bills cannot be approved above physically received quantities without deliberate exception override.',
        keyTakeaways:
          'Enable "On Received Quantities" bill control and route payments through Outstanding Receipts/Payments clearing accounts.',
        quizPrompt: 'Why does Odoo route payments through "Outstanding Payments" instead of crediting Bank GL immediately upon payment entry?',
        quizRubric: 'Cash stays in a transit clearing account until verified against the actual imported bank statement during reconciliation.',
        quizQuestions: [
          {
            prompt: 'Which PO billing policy enforces paying only for quantities verified at the warehouse?',
            options: ['On Ordered Quantities', 'On Received Quantities', 'Advance lump sum', 'Manual entry'],
            correct: 1,
            explanation: 'Received-quantity control operationalizes 3-way matching automatically.',
          },
          {
            prompt: 'When an invoice is paid via cheque that has not yet cleared the bank, which account holds the balance temporarily?',
            options: ['Share Capital', 'Outstanding Payments clearing account', 'Retained Earnings', 'Inventory'],
            correct: 1,
            explanation: 'Only actual bank statement matching clears Outstanding Payments into the final Bank GL.',
          },
          {
            type: 'true_false',
            prompt: 'Posted Odoo invoices are reversed via Credit Notes so the original voucher stays visible for auditors.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Reversal entries preserve complete audit lineage.',
          },
        ],
      },
      {
        title: 'Automated Inventory Valuation & Clearing Accounts',
        week: 3,
        content:
          'Choose **AVCO (Weighted Average)** or **FIFO** costing per product category combined with **Automated Inventory Valuation**. Trace the exact double-entry flow:\n1. Goods Receipt: `Dr Inventory / Cr Stock Interim (Received)`\n2. Vendor Bill: `Dr Stock Interim (Received) / Cr Accounts Payable`\n3. Delivery: `Dr Stock Interim (Delivered) / Cr Inventory`\n4. Customer Invoice: `Dr COGS / Cr Stock Interim (Delivered)`\n\nReconcile both Stock Interim accounts to zero/timed items every month-end.',
        keyTakeaways:
          'Tie Inventory sub-ledger value to the GL Valuation account monthly and investigate stale Stock Interim balances.',
        quizPrompt: 'A positive balance sits in `Stock Interim (Received)` at month-end. What operational reality does that reveal?',
        quizRubric: 'Goods were physically received into the warehouse, but the supplier bill has not yet been posted (an unbilled goods accrual!).',
        quizQuestions: [
          {
            prompt: 'Under perpetual automated valuation, receiving inventory prior to getting the supplier bill creates:',
            options: [
              'Dr Inventory; Cr Stock Interim (Received)',
              'Dr COGS; Cr Cash',
              'Dr Revenue; Cr Bank',
              'No GL entry',
            ],
            correct: 0,
            explanation: 'The asset enters stock immediately while the interim liability awaits the vendor bill.',
          },
          {
            prompt: 'Comparing Inventory Valuation Report vs. Balance Sheet Inventory GL checks:',
            options: [
              'Marketing ROI',
              'That warehouse quantities × unit cost match General Ledger stock assets exactly',
              'Email latency',
              'Password strength',
            ],
            correct: 1,
            explanation: 'Manual journal postings to the Inventory GL cause variances caught immediately by this tie-out.',
          },
          {
            type: 'true_false',
            prompt: 'Analysts should post manual miscellaneous adjustments straight into the Automated Inventory asset account.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Always adjust via Inventory Adjustments so physical sub-ledger and GL stay synchronized.',
          },
        ],
      },
      {
        title: 'Bank Feeds, Reconciliation Models & FX Differences',
        week: 4,
        content:
          'Import bank/mobile-money statements regularly and apply **Reconciliation Models** (write-off rules for recurring bank charges, loan fees, or merchant commissions) to clear routine entries cleanly while keeping human review on large/unusual lines.\n\nFor foreign-currency invoices, verify automated exchange rates and review **Realized Exchange Gain/Loss** upon settlement plus **Unrealized FX Revaluation** at month-end closing.',
        keyTakeaways:
          'Match bank feeds strictly—never force bank balances via manual Miscellaneous entries. Revalue open FX balances at period-end.',
        quizPrompt: 'Why create a Reconciliation Model for monthly bank service fees instead of booking lump sums annually?',
        quizRubric: 'Keeps monthly P&L expenses accurate, matches statement lines cleanly to exact dates, and maintains zero drift between bank and GL.',
        quizQuestions: [
          {
            prompt: 'When a USD supplier invoice is paid later at a higher ZMW/USD exchange rate, the ERP posts:',
            options: ['Inventory shrink', 'Realized Foreign Exchange Loss', 'VAT credit', 'Deferred Revenue'],
            correct: 1,
            explanation: 'Settling monetary liabilities at a weaker local rate generates a realized FX loss.',
          },
          {
            prompt: 'What is the main benefit of bank Reconciliation Models for standard bank fees?',
            options: [
              'Hides bank statements',
              'Automates consistent GL account coding and speeds monthly bank close accurately',
              'Cancels bank overdrafts',
              'Disables audit logs',
            ],
            correct: 1,
            explanation: 'Standardized rules cut manual typing errors on repetitive transactions.',
          },
          {
            type: 'true_false',
            prompt: 'Open foreign-currency AR/AP balances at year-end should be revalued at the closing spot exchange rate.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Accounting standards require closing-rate translation for monetary FX items.',
          },
        ],
      },
      {
        title: 'Analytic Accounting, Budgets & Cost Centers',
        week: 5,
        content:
          'Separate legal reporting (GL accounts) from management reporting using **Analytic Plans & Accounts** (Branches, Departments, Grants, Campaigns). Analytic distribution splits a single invoice line cleanly across multiple cost centers (`60% Branch A / 40% Branch B`) without multiplying duplicate GL codes.\n\nLayer **Analytic Budgets** on top to monitor Planned vs. Practical vs. Theoretical variance in real time across project managers.',
        keyTakeaways:
          'Keep your Chart of Accounts lean by putting Branches/Projects/Departments in Analytic Plans instead of cloning GL codes.',
        quizPrompt: 'Why avoid creating `6100-BranchA-Rent`, `6100-BranchB-Rent`, `6100-BranchC-Rent` across 20 branches?',
        quizRubric: 'Multiplies GL codes 20x, breaks consolidation, and ruins maintenance; keep one `6100 Rent` account tagged by Branch Analytic Account.',
        quizQuestions: [
          {
            prompt: 'Which Odoo feature tracks P&L profitability per branch, project, or donor grant without bloating the Chart of Accounts?',
            options: ['Invoice notes', 'Analytic Accounting & Distribution', 'Product tags only', 'Email templates'],
            correct: 1,
            explanation: 'Analytic dimensions slice any GL balance across arbitrary operational axes.',
          },
          {
            prompt: 'Splitting one ZMW 10,000 utility bill `70% Factory / 30% HQ` inside Odoo uses:',
            options: ['Two bank accounts', 'Analytic Distribution percentages on the bill line', 'Manual deletion', 'Cash rounding'],
            correct: 1,
            explanation: 'Percentage splits allocate cost cleanly with full drill-down traceability.',
          },
          {
            type: 'true_false',
            prompt: 'Analytic budgets let department heads compare actual spend against approved limits throughout the year.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Live variance tracking stops overruns well before fiscal year-end.',
          },
        ],
      },
      {
        title: 'Access Rights, Lock Dates & Audit Trail Hardening',
        week: 6,
        content:
          'Enforce **least-privilege role separation**: Billing Clerks create draft invoices, Finance Managers validate/post and approve vendor bills, Treasury executes bank transfers, and Accountants configure COA/Lock Dates. Never hand full `Administration / Settings` rights to day-to-day data entry staff.\n\nReview the **Chatter Log** (`tracking=True` audit trail) showing who altered credit limits, bank details, or prices and when. Set **Tax/Period Lock Dates** immediately after every monthly close and **Fiscal Year Lock** after external audit sign-off.',
        keyTakeaways:
          'Lock closed periods immediately, enforce role separation across Draft -> Approve -> Pay, and monitor Chatter changes on vendor bank details.',
        quizPrompt: 'Which two sensitive master-data changes should trigger mandatory secondary manager review in an ERP?',
        quizRubric: 'Supplier bank account edits (prevents payment diversion fraud) and customer credit-limit increases.',
        quizQuestions: [
          {
            prompt: 'Which security control prevents a billing clerk from altering posted figures from last quarter?',
            options: ['Changing button colors', 'Period Lock Dates paired with restricted role permissions', 'Exporting PDFs weekly', 'Renaming journals'],
            correct: 1,
            explanation: 'Hard lock dates prevent both accidental and malicious retroactive edits.',
          },
          {
            prompt: 'Monitoring Chatter history on Vendor Bank Account changes defends specifically against:',
            options: ['Slow printing', 'Payment-diversion / business-email-compromise fraud', 'VAT rate typos', 'FX rounding'],
            correct: 1,
            explanation: 'Independent callback verification + audit alerts block hijacked supplier payouts.',
          },
          {
            type: 'true_false',
            prompt: 'Giving every warehouse and sales user full Accounting Adviser privileges strengthens internal control.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Least-privilege access strictly limits posting and configuration rights to authorized roles.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Under Automated Perpetual Valuation in Odoo, receiving goods BEFORE the supplier bill arrives credits:',
        options: ['Accounts Payable', 'Stock Interim (Received)', 'Sales Revenue', 'Cash'],
        correct: 1,
        explanation: 'Interim received account holds unbilled inventory liability until the vendor bill posts.',
        points: 2,
      },
      {
        prompt: 'Which ERP feature prevents bloated Charts of Accounts while reporting profitability across 15 branches?',
        options: ['Duplicating every GL code 15 times', 'Analytic Accounting Plans', 'Invoice footer text', 'Separate databases per branch'],
        correct: 1,
        explanation: 'Analytic dimensions track branch/project profitability cleanly on a lean COA.',
        points: 2,
      },
      {
        prompt: 'How should an erroneous posted customer invoice be corrected to satisfy audit rules?',
        options: ['Delete the row from PostgreSQL', 'Issue and post a linked Credit Note reversal', 'Change amounts manually in Excel', 'Rename the customer'],
        correct: 1,
        explanation: 'Immutable sequential journals require formal reversals rather than deletion.',
        points: 2,
      },
      {
        prompt: 'Which PO control enforces matching vendor bills against warehouse delivery quantities?',
        options: ['On Ordered Quantities', 'On Received Quantities (3-way match)', 'Manual override', 'Draft quote only'],
        correct: 1,
        explanation: 'Billed qty cannot exceed received qty without flagged review.',
        points: 2,
      },
      {
        prompt: 'Which control blocks backdating transactions into a closed audited tax quarter?',
        options: ['Chatter message', 'Hard Tax/Fiscal Lock Dates', 'Dark theme', 'Multi-company logo'],
        correct: 1,
        explanation: 'Lock dates enforce period cut-off at the database validation layer.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Chatter audit logs help investigators detect unauthorized edits to supplier bank accounts.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Field tracking captures user, timestamp, old value, and new value.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Routine users creating sales drafts should also hold full System Administrator settings rights.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Segregation of duties requires least-privilege access.',
        points: 1,
      },
    ],
  }),

  // MCOO22: FIN-607
  buildCatalogCourse({
    index: 22,
    courseNumber: 'MCOO22',
    trackCode: 'FIN-607',
    title: 'Financial Modeling & Valuation Track',
    category: 'Economics & Finance',
    difficulty: 'advanced',
    durationWeeks: 6,
    priceZmw: 140,
    assessmentPlan: '6 module quizzes + capstone + final (75% 1 attempt)',
    summary:
      'Build institutional DCF and relative valuation models: FCFF derivation, WACC & CAPM beta relevering, terminal value sanity checks, trading comps, and football-field synthesis.',
    checkpointTitle: 'FIN-607 Capstone DCF & Comps Valuation Review',
    checkpointKind: 'capstone',
    checkpointQuestions: [
      {
        prompt: 'Which discount rate matches Unlevered Free Cash Flow (FCFF) to yield Enterprise Value?',
        options: ['Cost of Equity (Ke)', 'WACC (Weighted Average Cost of Capital)', 'Risk-Free Rate (Rf)', 'Dividend Yield'],
        correct: 1,
        explanation: 'FCFF belongs to both debt and equity holders, so it must be discounted at WACC.',
        points: 2,
      },
      {
        prompt: 'Enterprise Value = ZMW 500M, Total Debt = ZMW 120M, Cash = ZMW 40M, Shares = 10M. Implied Share Price:',
        options: ['ZMW 34.00', 'ZMW 42.00', 'ZMW 58.00', 'ZMW 66.00'],
        correct: 1,
        explanation: 'Equity Value = `500 - 120 + 40 = 420M`; Price = `420M / 10M = ZMW 42.00`.',
        points: 2,
      },
      {
        prompt: 'Under Gordon Growth (`TV = FCF_n*(1+g)/(WACC-g)`), what happens if perpetual growth `g` exceeds long-run nominal GDP?',
        options: [
          'The company mathematically grows larger than the entire economy forever (unrealistic valuation)',
          'Enterprise value becomes zero',
          'Beta turns negative',
          'Debt disappears',
        ],
        correct: 0,
        explanation: 'Terminal growth rates must remain conservative (`≤` long-term nominal GDP/inflation expectation).',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Pairing `EV / EBITDA` with Net Income violates numerator-denominator consistency.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'EV includes debt + equity -> pair with pre-debt metrics (Sales, EBITDA, EBIT). Equity Value -> pair with Net Income (P/E).',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Enterprise Value vs Equity Value Bridge',
        week: 1,
        content:
          'Master the core valuation bridge: **`Enterprise Value (EV) = Equity Value + Total Debt + Preferred Stock + Minority Interest - Cash & Equivalents`**.\n\nKeep **numerator-denominator consistency** sacred: `EV/Revenue`, `EV/EBITDA`, and `EV/EBIT` compare whole-firm value against whole-firm earnings; `P/E` and `P/B` compare equity value strictly against shareholder-only earnings/book equity.',
        keyTakeaways:
          'Subtract cash and add debt/minority interest to move from Equity Value to EV. Never mismatch EV with Net Income.',
        quizPrompt: 'Why is Cash subtracted when computing Enterprise Value during a takeover?',
        quizRubric: 'An acquirer buys the entire business including its balance-sheet cash, which immediately offsets the effective purchase cost.',
        quizQuestions: [
          {
            prompt: 'Which valuation multiple is properly matched in numerator and denominator?',
            options: ['EV / Net Income', 'Equity Value / EBITDA', 'EV / EBITDA', 'Share Price / Revenue per Total Firm'],
            correct: 2,
            explanation: 'Both EV and EBITDA belong to all capital providers (debt + equity).',
          },
          {
            prompt: 'A firm has Market Cap 300M, Debt 100M, Minority Interest 20M, Cash 50M. Enterprise Value is:',
            options: ['230M', '330M', '370M', '470M'],
            correct: 2,
            explanation: '`300 + 100 + 20 - 50 = 370M`.',
          },
          {
            type: 'true_false',
            prompt: 'A company with zero debt and excess cash has a lower Enterprise Value than its Market Cap.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Subtracting excess cash puts EV below Equity Value.',
          },
        ],
      },
      {
        title: 'Unlevered Free Cash Flow (FCFF) Forecasting',
        week: 2,
        content:
          'Derive FCFF cleanly from operating profit: **`FCFF = EBIT × (1 - Tax Rate) + D&A - CapEx - ΔNet Working Capital`**.\n\nNotice what is intentionally **excluded**: Interest Expense and Debt Principal Flows (because capital structure effects are captured inside WACC). Remember to ensure long-run convergence where terminal CapEx roughly balances terminal D&A plus modest growth reinvestment.',
        keyTakeaways:
          'Exclude interest from FCFF. Deduct cash increases in Net Working Capital (`ΔNWC = Ending - Beginning`).',
        quizPrompt: 'Compute FCFF: EBIT = 100, Tax = 30%, D&A = 20, CapEx = 30, ΔNWC = +10.',
        quizRubric: '`100(0.70) + 20 - 30 - 10 = 70 + 20 - 40 = 50`.',
        quizQuestions: [
          {
            prompt: 'Why is Interest Expense omitted when computing Unlevered Free Cash Flow (FCFF)?',
            options: [
              'Interest is tax-exempt globally',
              'Financing costs are already reflected in the WACC discount rate; including them in FCFF would double-count debt cost',
              'Interest never uses cash',
              'Balance sheets hide debt',
            ],
            correct: 1,
            explanation: 'Keep cash flows capital-structure neutral when discounting by WACC.',
          },
          {
            prompt: 'An increase in Net Working Capital (`+ΔNWC`) does what to FCFF?',
            options: ['Increases FCFF', 'Reduces FCFF (cash absorbed into AR/Inventory)', 'Zero impact', 'Doubles D&A'],
            correct: 1,
            explanation: 'Cash tied up in operations is unavailable to distribute to investors.',
          },
          {
            type: 'true_false',
            prompt: 'Using market values (not stale historical book values) for Debt and Equity weights inside WACC is best practice.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'WACC measures investors’ current opportunity cost of capital.',
          },
        ],
      },
      {
        title: 'Cost of Capital: CAPM, Relevered Beta & WACC',
        week: 3,
        content:
          'Compute **`WACC = (E / (D+E)) × Ke + (D / (D+E)) × Kd × (1 - t)`**, where Cost of Equity uses CAPM: **`Ke = Rf + β_levered × ERP` (+ Country Risk Premium where applicable)**.\n\nWhen valuing a private firm, take peer **levered betas**, **unlever** each using Hamada’s equation (`β_U = β_L / (1 + (1-t)(D/E))`), average the pure business risk `β_U`, and **relever** to the target’s optimal debt ratio.',
        keyTakeaways:
          'Match currency and inflation basis between Cash Flows and WACC. Multiply cost of debt by `(1 - tax)` for the interest tax shield.',
        quizPrompt: 'If E = 60%, D = 40%, Ke = 16%, pre-tax Kd = 10%, tax = 30%, compute WACC.',
        quizRubric: '`0.60(16%) + 0.40(10%)(0.70) = 9.6% + 2.8% = 12.4%`.',
        quizQuestions: [
          {
            prompt: 'Why multiply pre-tax Cost of Debt (`Kd`) by `(1 - Tax Rate)` inside WACC?',
            options: [
              'To penalize lenders',
              'To reflect the tax-deductibility shield of corporate interest payments',
              'To inflate Enterprise Value',
              'To convert nominal to real rates',
            ],
            correct: 1,
            explanation: 'Interest reduces taxable income, lowering effective after-tax borrowing cost.',
          },
          {
            prompt: 'Match cash-flow currency to discount-rate currency: if projecting USD cash flows, discount using:',
            options: ['Local ZMW inflation rate', 'USD-denominated WACC (consistent currency risk-free rate & inflation)', 'Random LIBOR guess', 'Zero'],
            correct: 1,
            explanation: 'Mixing local-currency WACC with USD cash flows severely distorts present values.',
          },
          {
            type: 'true_false',
            prompt: 'Unlevering peer betas isolates core operating business risk before re-applying the target company’s leverage.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Hamada unlevering/relevering prevents financial-leverage distortions.',
          },
        ],
      },
      {
        title: 'Terminal Value Cross-Checks (Perpetuity vs Exit Multiple)',
        week: 4,
        content:
          'Terminal Value often represents **60–75% of DCF value**—so inspect it relentlessly using **BOTH** methods together:\n- **Perpetuity Growth (Gordon)**: `TV = FCFF_n × (1 + g) / (WACC - g)`\n- **Exit Multiple**: `TV = EBITDA_n × Exit EV/EBITDA`\n\nAlways cross-check implied output: back-solve the **implied perpetuity `g`** from your Exit Multiple, and the **implied EV/EBITDA** from your Gordon Growth `g`!',
        keyTakeaways:
          'Always cross-check Gordon Growth against Exit Multiple TV. Never let `g` exceed long-run nominal GDP growth.',
        quizPrompt: 'If terminal FCF = 105M, WACC = 12%, and g = 2%, compute Terminal Value.',
        quizRubric: '`105 / (0.12 - 0.02) = 105 / 0.10 = 1,050M`.',
        quizQuestions: [
          {
            prompt: 'Terminal FCF Year 5 = 100M, g = 3%, WACC = 13%. Compute Terminal Value at Year 5:',
            options: ['769M', '1,000M', '1,030M', '1,300M'],
            correct: 2,
            explanation: '`100 × (1.03) / (0.13 - 0.03) = 103 / 0.10 = 1,030M`.',
          },
          {
            prompt: 'Which timing error wrongly inflates DCF Enterprise Value by ~10–15%?',
            options: [
              'Discounting Year 5 Terminal Value back by 5 years (or mid-year correctly)',
              'Forgetting to discount Terminal Value back to Present Value (`/(1+WACC)^n`)',
              'Checking implied `g`',
              'Using decimal tax rates',
            ],
            correct: 1,
            explanation: 'Terminal Value sits at the end of Year N and must be discounted to today.',
          },
          {
            type: 'true_false',
            prompt: 'Checking the implied EV/EBITDA multiple generated by your Gordon Growth formula guards against overly aggressive assumptions.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Dual cross-checks catch unrealistic terminal values instantly.',
          },
        ],
      },
      {
        title: 'Trading Comparables & Precedent Transactions',
        week: 5,
        content:
          'Value relative to market benchmarks by selecting **5–8 true peers** matching sector, scale, growth profile, and margin structure—not random giants.\n\n**Calendarize** peer financials to a matching 12-month period, **normalize** one-off impairments or FX gains, and compare **Median** (resistant to outliers) alongside 25th–75th percentiles. Note **Precedent Transactions** usually trade above public Trading Comps because they include a **control premium** (often 15–30%).',
        keyTakeaways:
          'Calendarize peer fiscal years, strip one-offs, and use medians/quartiles rather than raw outlier-skewed means.',
        quizPrompt: 'Why do M&A Precedent Transaction multiples typically exceed public Trading Comps multiples?',
        quizRubric: 'Acquirers pay a control premium for strategic synergies and full governance control.',
        quizQuestions: [
          {
            prompt: 'Why report Peer **Median** alongside 25th–75th percentile rather than only Simple Mean?',
            options: [
              'Medians ignore negative profits',
              'Single extreme outlier firms heavily distort arithmetic means',
              'Means violate accounting standards',
              'Spreadsheets lack `AVERAGE`',
            ],
            correct: 1,
            explanation: 'Quartiles and medians give robust representative valuation bands.',
          },
          {
            prompt: 'What does "calendarizing" peer financials align?',
            options: [
              'Brand colors',
              'Different fiscal year-end dates to a uniform 12-month comparison window (e.g., LTM or CY2026)',
              'Currency fonts',
              'Board meeting dates',
            ],
            correct: 1,
            explanation: 'Comparing a 2024 year-end peer to a 2026 forecast target skews multiples.',
          },
          {
            type: 'true_false',
            prompt: 'Illiquid private companies typically warrant a liquidity/marketability discount compared to actively traded public stocks.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Lack of easy exit lowers fair value relative to liquid listed shares.',
          },
        ],
      },
      {
        title: 'Sensitivity Tables, Football Field & Investment Memo',
        week: 6,
        content:
          'Present valuation as a **defensible range, never one fake-precision decimal** (e.g., `"ZMW 39.50 – 46.20"`, not `"ZMW 42.3718"`). Build a **2D Data Table** testing `WACC (±100 bps)` vs `Terminal g (±50 bps)` and visualize Trading Comps, Precedents, and DCF side by side on a **Football Field Chart**.\n\nConclude the investment memo with **3 thesis pillars, 3 key downside catalysts**, and an unambiguous Buy/Hold/Pass recommendation.',
        keyTakeaways:
          'Synthesize multiple valuation lenses on a Football Field chart and avoid false single-point precision.',
        quizPrompt: 'Name three methodologies commonly stacked on an institutional Football Field valuation chart.',
        quizRubric: 'DCF (Gordon Growth & Exit Multiple), Public Trading Comps (EV/EBITDA, P/E), and M&A Precedent Transactions (plus 52-week trading range if public).',
        quizQuestions: [
          {
            prompt: 'What is the main purpose of a Football Field chart?',
            options: [
              'Plotting soccer attendance',
              'Visually triangulating overlapping valuation ranges across DCF, Trading Comps, and Precedents',
              'Tracking daily petty cash',
              'Sorting employee birthdays',
            ],
            correct: 1,
            explanation: 'Overlapping bands highlight the most credible intrinsic valuation zone.',
          },
          {
            prompt: 'If WACC rises by 100 bps while cash flows remain unchanged, DCF Enterprise Value:',
            options: ['Increases', 'Decreases', 'Stays unchanged', 'Doubles'],
            correct: 1,
            explanation: 'Higher discount rates reduce the present value of distant future cash flows.',
          },
          {
            type: 'true_false',
            prompt: 'Quoting valuation to two decimal places ("fair value is exactly ZMW 41.83") conveys disciplined institutional modeling.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Intrinsic valuation is sensitive to assumptions; communicate disciplined ranges.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Market Cap = 400M, Total Debt = 150M, Cash = 50M, Minority Interest = 10M. Enterprise Value is:',
        options: ['490M', '500M', '510M', '610M'],
        correct: 2,
        explanation: '`400 + 150 + 10 - 50 = 510M`.',
        points: 2,
      },
      {
        prompt: 'EBIT = 200, Tax = 25%, D&A = 40, CapEx = 50, ΔNWC = +20. Compute FCFF:',
        options: ['120', '140', '160', '210'],
        correct: 0,
        explanation: '`200(0.75) + 40 - 50 - 20 = 150 + 40 - 70 = 120`.',
        points: 2,
      },
      {
        prompt: 'Weights: 70% Equity (Ke = 15%), 30% Debt (pre-tax Kd = 10%, tax = 20%). WACC equals:',
        options: ['12.9%', '13.5%', '14.1%', '11.4%'],
        correct: 0,
        explanation: '`0.70(15%) + 0.30(10%)(0.80) = 10.5% + 2.4% = 12.9%`.',
        points: 2,
      },
      {
        prompt: 'Year 5 FCF = 80M, perpetual g = 2.5%, WACC = 10.5%. Terminal Value at Year 5 is:',
        options: ['800M', '1,000M', '1,025M', '1,200M'],
        correct: 2,
        explanation: '`80 × 1.025 / (0.105 - 0.025) = 82 / 0.08 = 1,025M`.',
        points: 2,
      },
      {
        prompt: 'Which multiple preserves numerator-denominator consistency for a heavily leveraged company?',
        options: ['EV / Net Income', 'Market Cap / EBIT', 'EV / EBITDA', 'Share Price / Debt'],
        correct: 2,
        explanation: 'Both EV and EBITDA represent pre-debt claims across all capital holders.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Precedent M&A transaction multiples generally incorporate control premiums paid by acquirers.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Control and synergy value elevate transaction multiples relative to minority share trading.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Discounting USD cash flows using a high local-currency inflation WACC produces an accurate valuation.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Currency and inflation expectations must always match between cash flows and discount rate.',
        points: 1,
      },
    ],
  }),

  // MCOO23: RES-608
  buildCatalogCourse({
    index: 23,
    courseNumber: 'MCOO23',
    trackCode: 'RES-608',
    title: 'Quantitative Dissertation Analytics',
    category: 'Research & Writing',
    difficulty: 'advanced',
    durationWeeks: 6,
    priceZmw: 145,
    assessmentPlan: '6 module quizzes + capstone + final (75% 1 attempt)',
    summary:
      'Execute defensible quantitative research from research design and power sizing through OLS regression diagnostics, panel/logit models, robustness checks, and publication tables.',
    checkpointTitle: 'RES-608 Capstone Regression & Robustness Review',
    checkpointKind: 'capstone',
    checkpointQuestions: [
      {
        prompt: 'A regression coefficient on `education_years` equals `0.08` (`p = 0.004`) when the dependent variable is `ln(wage)`. Correct interpretation:',
        options: [
          'Each extra year adds ZMW 0.08 to wages',
          'Each extra year is associated with ~8% higher wages, holding other included controls constant',
          'Education explains 8% of wage variance',
          'Proof of 100% pure causation without any omitted variable bias',
        ],
        correct: 1,
        explanation: 'Log-level slope `β` approximates percentage change (`≈ 100 × β%`) associational holding controls fixed.',
        points: 2,
      },
      {
        prompt: 'Which regression assumption violation leaves OLS coefficients unbiased but ruins standard errors and p-values unless corrected?',
        options: ['Omitted confounding variable', 'Heteroskedasticity (non-constant error variance)', 'Reverse causality', 'Data entry error'],
        correct: 1,
        explanation: 'Use heteroskedasticity-robust (or clustered) standard errors to restore valid inference.',
        points: 2,
      },
      {
        prompt: 'Why is `p < 0.05` NEVER enough alone to evaluate a finding?',
        options: [
          'Large samples make tiny trivial effects statistically significant; also inspect effect size, confidence intervals, and practical meaning',
          'p-values only work on strings',
          'p-values measure exact probability the null is true',
          'p < 0.05 proves causality automatically',
        ],
        correct: 0,
        explanation: 'Always pair significance tests with magnitude, 95% CI, and economic/clinical relevance.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Adding irrelevant variables always improves Adjusted R-squared.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Adjusted R-squared penalizes unnecessary predictors that fail to add real explanatory power.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Research Questions, Identification & Power Sizing',
        week: 1,
        content:
          'Frame a **testable quantitative hypothesis** specifying Population, Intervention/Predictor, Comparator, Outcome, and Timeframe. Distinguish **Descriptive** ("what is?"), **Associational/Predictive** ("what correlates?"), and **Causal** ("what happens if X changes?") claims honestly.\n\nCompute **minimum sample size / statistical power (typically 80%, α = 0.05)** BEFORE fieldwork so underpowered studies do not mistake real effects for noise.',
        keyTakeaways:
          'Align claim language to research design. Size sample power upfront rather than collecting convenience numbers blindly.',
        quizPrompt: 'What is a Type II error (β) in hypothesis testing?',
        quizRubric: 'Failing to reject a false null hypothesis (missing a genuine effect, often due to insufficient sample size/power).',
        quizQuestions: [
          {
            prompt: 'Which research error occurs when an underpowered sample fails to detect a real existing effect?',
            options: ['Type I error (false positive)', 'Type II error (false negative)', 'Multicollinearity', 'Transposition error'],
            correct: 1,
            explanation: 'Low statistical power raises Type II error risk.',
          },
          {
            prompt: 'Which question phrasing is honest for observational cross-sectional survey data lacking an experiment?',
            options: [
              'Proves definitively that X causes Y',
              'Examines whether X is significantly associated with Y conditional on controls',
              'Guarantees 100% policy impact',
              'Eliminates all confounders',
            ],
            correct: 1,
            explanation: 'Avoid causal verbs ("causes", "reduces") without a credible identification strategy.',
          },
          {
            type: 'true_false',
            prompt: 'Clustered sampling (e.g., pupils inside schools) requires larger total sample sizes due to intra-cluster correlation.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Observations inside the same cluster share unobserved shocks, reducing effective sample size.',
          },
        ],
      },
      {
        title: 'Descriptive Tables, Assumptions & Exploratory Tests',
        week: 2,
        content:
          'Begin every dissertation Results chapter with **Table 1: Summary Statistics** (`N`, Mean, SD, Median/IQR for skewed metrics, Min/Max) so readers immediately spot missingness, sample limits, and outliers.\n\nMatch bivariate tests cleanly to data types: **Two-sample t-test / Mann-Whitney U** (continuous vs 2 groups), **ANOVA / Kruskal-Wallis** (continuous vs 3+ groups), **Chi-square / Fisher exact** (categorical × categorical), and **Pearson / Spearman** (correlation). Remember: check normality of *regression residuals*, not raw skewed predictors!',
        keyTakeaways:
          'Report Median & IQR for heavily skewed variables (income/firm size). Match parametric vs. non-parametric tests thoughtfully.',
        quizPrompt: 'Which summary pair best describes heavily right-skewed household income data?',
        quizRubric: 'Median and Interquartile Range (IQR), because extreme rich households drag Mean and SD upward.',
        quizQuestions: [
          {
            prompt: 'Which test checks association between two categorical variables (e.g., Gender × Employment Status)?',
            options: ['Chi-square test of independence', 'Paired t-test', 'Durbin-Watson test', 'VIF'],
            correct: 0,
            explanation: 'Chi-square compares observed vs. expected contingency cell frequencies.',
          },
          {
            prompt: 'For non-normal ordinal/skewed continuous data across 3 independent groups, use:',
            options: ['Kruskal-Wallis test', 'One-sample z-test', 'Pearson r', 'Cronbach alpha'],
            correct: 0,
            explanation: 'Kruskal-Wallis is the non-parametric rank equivalent of one-way ANOVA.',
          },
          {
            type: 'true_false',
            prompt: 'In OLS, normality assumptions apply to the error term/residuals rather than requiring every X predictor to be bell-shaped.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Binary dummy predictors are obviously valid in OLS without being normally distributed.',
          },
        ],
      },
      {
        title: 'Multiple OLS Regression & Interaction Interpretation',
        week: 3,
        content:
          'Write out functional forms explicitly:\n- **Level-Level**: `ΔY = β ΔX`\n- **Log-Level**: `%ΔY ≈ 100β ΔX`\n- **Log-Log**: `%ΔY = β %ΔX` (elasticity!)\n\nInterpret **interaction terms** (`β3 × Treat × Female`) carefully: `β1` is the treatment effect *only for the reference group (`Female = 0`)*—the effect for women equals `β1 + β3`! Include **control variables** deliberately (never dump post-treatment "bad controls" or colliders).',
        keyTakeaways:
          'Distinguish level, semi-log, and log-log coefficients accurately. Watch reference categories when interpreting interactions.',
        quizPrompt: 'In `ln(sales) = 1.2 + 0.65 * ln(ad_spend)`, interpret `0.65`.',
        quizRubric: 'A 1% increase in ad spend is associated with a 0.65% increase in sales (elasticity).',
        quizQuestions: [
          {
            prompt: 'In `score = 50 + 6*Tutored + 4*Female - 2*(Tutored*Female)`, what is the estimated tutoring effect for Females?',
            options: ['6', '4', '2', '8'],
            correct: 1,
            explanation: 'Evaluating the partial derivative with respect to `Tutored` when `Female = 1` gives `6 + (-2)(1) = 4`.',
          },
          {
            prompt: 'What is a "bad control" in causal regression?',
            options: [
              'A baseline variable measured before treatment',
              'A post-treatment outcome variable caused by the treatment itself, blocking part of its real effect',
              'An age variable',
              'An intercept term',
            ],
            correct: 1,
            explanation: 'Conditioning on mediators/outcomes induced by treatment creates post-treatment bias.',
          },
          {
            type: 'true_false',
            prompt: 'Omitting a variable correlated with BOTH the main predictor X and outcome Y introduces Omitted Variable Bias.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Confounders distort OLS coefficient estimates away from true partial effects.',
          },
        ],
      },
      {
        title: 'Regression Diagnostics: Heteroskedasticity, VIF & Clustering',
        week: 4,
        content:
          'Test OLS health systematically: inspect **Residuals vs Fitted plots** and **Breusch-Pagan** for heteroskedasticity (fix with **HC3 / Huber-White robust SEs**); inspect **Variance Inflation Factor (`VIF`)** for multicollinearity (`VIF > 10` inflates SEs—note high VIF among interaction terms or age+age² is harmless); and **cluster standard errors** at the level of treatment assignment or group sampling (school, district, firm).',
        keyTakeaways:
          'Always report robust or clustered standard errors where appropriate. Remember multicollinearity never biases OLS slopes—it widens SEs.',
        quizPrompt: 'If observations repeat across 40 districts over 5 years, at what level should you typically cluster standard errors?',
        quizRubric: 'At the district level (or treatment assignment level) to account for within-district serial and cross-sectional correlation.',
        quizQuestions: [
          {
            prompt: 'What problem does a `VIF` score above 10 indicate?',
            options: [
              'Model has zero error',
              'High multicollinearity inflating coefficient standard errors',
              'Missing dependent variable',
              'Non-binary dummy',
            ],
            correct: 1,
            explanation: 'Correlated predictors share overlapping variance, making individual slopes imprecise.',
          },
          {
            prompt: 'If residuals fan out cleanly like a megaphone across higher fitted values, apply:',
            options: ['Delete the largest 30% of rows', 'Heteroskedasticity-robust (or log-transformed) specification', 'Drop the intercept', 'Ignore p-values'],
            correct: 1,
            explanation: 'Robust SEs preserve valid inference under non-constant error variance.',
          },
          {
            type: 'true_false',
            prompt: 'Ignoring within-firm correlation in panel data typically makes standard errors look artificially TOO small (overstating significance).',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Clustered SEs correct overstated t-statistics caused by correlated errors.',
          },
        ],
      },
      {
        title: 'Binary Outcomes (Logit) & Panel Fixed Effects',
        week: 5,
        content:
          'For binary outcomes (`0/1` loan default, adoption, graduation), use **Logistic Regression (Logit)** reporting **Average Marginal Effects (AMEs)** or **Odds Ratios** (never confuse Odds Ratios with Risk Ratios when the outcome is common!).\n\nWith repeated panel data (`firm × year`), apply **Entity Fixed Effects** to strip all time-invariant unobserved heterogeneity (firm culture, geography) and **Time Fixed Effects** to absorb common macro shocks (inflation, national recessions).',
        keyTakeaways:
          'Present Average Marginal Effects alongside Logit tables for intuitive percentage-point interpretation. Use two-way Fixed Effects in panels.',
        quizPrompt: 'What unobserved confounders do Firm Fixed Effects automatically eliminate in a 10-year firm panel?',
        quizRubric: 'Any firm attribute that stays constant over time (e.g., founding culture, fixed location, baseline industry quality).',
        quizQuestions: [
          {
            prompt: 'Which output from a Logistic Regression translates most directly into percentage-point probability change?',
            options: ['Raw log-odds coefficient', 'Average Marginal Effect (AME)', 'Pseudo-R²', 'Chi-square df'],
            correct: 1,
            explanation: 'AMEs express intuitive probability shifts (e.g., `+6.4 percentage points`).',
          },
          {
            prompt: 'In a panel regression with Entity + Year Fixed Effects, can you estimate the coefficient on a firm’s fixed founding city?',
            options: [
              'Yes, seamlessly',
              'No—time-invariant variables are collinear with Entity Fixed Effects and get absorbed',
              'Only if multiplied by 100',
              'Only without robust SEs',
            ],
            correct: 1,
            explanation: 'Within-entity estimators rely solely on variation over time inside each unit.',
          },
          {
            type: 'true_false',
            prompt: 'Odds Ratios overestimate Relative Risk substantially when the outcome probability exceeds ~10–15%.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Quote odds accurately as odds—never say "3 times more likely" for an Odds Ratio of 3.0 on common events.',
          },
        ],
      },
      {
        title: 'Robustness Checks & Publication-Ready Tables',
        week: 6,
        content:
          'Prove findings are not fragile p-hacked flukes via a dedicated **Robustness Section**: build nested models (`Col 1` baseline -> `Col 2` + controls -> `Col 3` + Fixed Effects), test alternative outcome definitions, compare raw vs. winsorized samples, and run placebo checks.\n\nFormat tables cleanly: report **exact coefficients, standard errors in parentheses, R²/Adjusted R², N, Fixed Effect indicators, and SE type note**—never dump raw unedited software console screenshots into a dissertation!',
        keyTakeaways:
          'Show nested progressive model columns + robustness tests. Never paste raw SPSS/STATA screenshots into final chapters.',
        quizPrompt: 'List three mandatory footnotes beneath every publication regression table.',
        quizRubric: 'What values sit in parentheses (robust/clustered SEs + cluster unit), significance star thresholds (`* p<0.10, ** p<0.05, *** p<0.01`), and sample/FE notes.',
        quizQuestions: [
          {
            prompt: 'What is "p-hacking"?',
            options: [
              'Encrypting survey files',
              'Testing dozens of undisclosed subsets/specifications until one crosses `p < 0.05` and reporting only that run',
              'Running a pre-registered power calculation',
              'Checking VIF diagnostics',
            ],
            correct: 1,
            explanation: 'Selective reporting inflates false positives drastically.',
          },
          {
            prompt: 'Why present 3–4 progressive columns (`no controls -> +controls -> +FE`) in a main regression table?',
            options: [
              'To fill empty paper',
              'So readers verify coefficient stability and spot confounding shifts transparently',
              'To hide sample size drops',
              'To avoid stating R²',
            ],
            correct: 1,
            explanation: 'Stable magnitudes across specifications bolster credibility.',
          },
          {
            type: 'true_false',
            prompt: 'A well-written table footnote always specifies whether parentheses show standard errors, clustered SEs, t-stats, or z-stats.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Unlabeled parenthetical numbers confuse reviewers immediately.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'In `ln(earnings) = 2.1 + 0.12 * Training`, approximate effect of Training on earnings is:',
        options: ['+ZMW 0.12', '+12% approximately', '+2.1%', '-12%'],
        correct: 1,
        explanation: 'Log-level coefficient `0.12` represents ~12% higher earnings (exact: `exp(0.12) - 1 = 12.7%`).',
        points: 2,
      },
      {
        prompt: 'Which diagnostic issue leaves OLS slopes unbiased while invalidating classical homoskedastic standard errors?',
        options: ['Heteroskedasticity', 'Omitted variable bias', 'Selection bias', 'Data duplication'],
        correct: 0,
        explanation: 'Robust / clustered standard errors fix heteroskedastic inference.',
        points: 2,
      },
      {
        prompt: 'In `score = 50 + 6*Tutored + 4*Female - 2*(Tutored*Female)`, estimated tutoring effect for Females equals:',
        options: ['2', '4', '6', '8'],
        correct: 1,
        explanation: 'Partial effect of `Tutored` when `Female = 1` is `6 + (-2)(1) = 4`.',
        points: 2,
      },
      {
        prompt: 'Entity Fixed Effects in a panel model eliminate bias from:',
        options: ['Time-varying income shocks', 'All unobserved time-invariant entity traits', 'Measurement error in Y', 'Small sample noise'],
        correct: 1,
        explanation: 'Each entity serves as its own control across time.',
        points: 2,
      },
      {
        prompt: 'Which statistic best translates a Logit regression into percentage-point probability impact?',
        options: ['Log-odds intercept', 'Average Marginal Effect (AME)', 'VIF', 'Durbin-Watson'],
        correct: 1,
        explanation: 'AMEs report direct average change in predicted probability.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Statistically significant `p < 0.01` automatically proves a finding is practically large and causally true.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Large N detects tiny trivial correlations; causality hinges on identification design.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Reporting progressive model columns alongside alternative winsorized robustness checks demonstrates transparent research practice.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Sensitivity transparency protects against selective reporting.',
        points: 1,
      },
    ],
  }),

  // MCOO24: DAT-609
  buildCatalogCourse({
    index: 24,
    courseNumber: 'MCOO24',
    trackCode: 'DAT-609',
    title: 'Python Automation & APIs for Analysts',
    category: 'Data & Analytics',
    difficulty: 'advanced',
    durationWeeks: 6,
    priceZmw: 145,
    assessmentPlan: '6 module quizzes + capstone + final (75% 1 attempt)',
    summary:
      'Connect Python pipelines to REST APIs reliably: HTTP status handling, pagination, OAuth/API key hygiene, exponential backoff retries, Pydantic validation, scheduling, and alerts.',
    checkpointTitle: 'DAT-609 Capstone REST API Pipeline Review',
    checkpointKind: 'capstone',
    checkpointQuestions: [
      {
        prompt: 'Which HTTP status code specifically indicates API rate limiting, requiring backoff before retry?',
        options: ['200 OK', '401 Unauthorized', '404 Not Found', '429 Too Many Requests'],
        correct: 3,
        explanation: 'Respect `Retry-After` headers and apply exponential backoff with jitter on `429` and transient `5xx` errors.',
        points: 2,
      },
      {
        prompt: 'Where should live API keys and bearer tokens be stored for scheduled analyst scripts?',
        options: [
          'Hardcoded inside the GitHub `.py` file',
          'In environment variables / secret manager (excluded from Git via `.gitignore`)',
          'In the CSV header comment',
          'Inside README markdown examples',
        ],
        correct: 1,
        explanation: 'Secrets never belong in source control.',
        points: 2,
      },
      {
        prompt: 'Why pass an explicit `timeout=30` argument on every `requests.get()` call?',
        options: [
          'It speeds up DNS lookups 10x',
          'Without a timeout, a hung remote server can freeze scheduled pipelines indefinitely',
          'It converts XML to CSV automatically',
          'It bypasses TLS certificates',
        ],
        correct: 1,
        explanation: 'Explicit connect/read timeouts prevent zombie jobs blocking cron schedules.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Cursor-based pagination is safer than offset pagination when new rows are inserted frequently during extraction.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Offset paging can skip or duplicate records when live inserts shift page boundaries mid-loop.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'REST Fundamentals, Status Codes & Timeouts',
        week: 1,
        content:
          'Treat every external API call defensively. Inspect **HTTP status families**: `2xx` Success, `400` Bad Request (your input bug—do NOT retry), `401/403` Auth/Permission failure, `404` Missing resource, `429` Rate Limited (wait + retry), and `5xx` Transient Server Error (retry with backoff).\n\nAlways use a reusable `requests.Session()` with explicit **`timeout=(5, 30)`** and call `resp.raise_for_status()` immediately before calling `.json()`.',
        keyTakeaways:
          'Reuse HTTP sessions, set explicit timeouts on every call, and never blindly retry `400`/`401`/`404` client bugs.',
        quizPrompt: 'Which status codes merit automated retry vs. immediate abort?',
        quizRubric: 'Retry `429`, `502`, `503`, `504` (transient); abort and alert on `400`, `401`, `403`, `404` (client/auth bugs).',
        quizQuestions: [
          {
            prompt: 'Which status code confirms an expired or missing API credential?',
            options: ['200', '401', '429', '503'],
            correct: 1,
            explanation: '`401 Unauthorized` signals invalid/missing authentication credentials.',
          },
          {
            prompt: 'Why should `requests.get(url)` ALWAYS include `timeout=`?',
            options: [
              'To compress JSON payloads',
              'To prevent stalled network sockets from hanging scripts forever',
              'To bypass rate limits',
              'To disable HTTPS checks',
            ],
            correct: 1,
            explanation: 'Default `timeout=None` in `requests` can stall cron pipelines indefinitely.',
          },
          {
            type: 'true_false',
            prompt: 'Retrying a `400 Bad Request` ten times automatically fixes malformed query parameters.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Client bugs fail identically every attempt and waste API quota.',
          },
        ],
      },
      {
        title: 'API Secret Hygiene & Environment Variables',
        week: 2,
        content:
          'Load tokens from `os.environ["PARTNER_API_KEY"]` using local `.env` files listed strictly inside **`.gitignore`**. Commit only a blank `.env.example` documenting required variable names with empty values.\n\nNever print `headers` or full auth URLs (some APIs put keys in query strings!) into logs. Mask secrets automatically and verify TLS certificates (`verify=True` always).',
        keyTakeaways:
          'Store secrets in environment variables, ignore `.env` in Git, redact auth headers from logs, and keep TLS verification enabled.',
        quizPrompt: 'What happens if you accidentally commit a `.env` file with an active key to a public repo?',
        quizRubric: 'Even deleting it in the next commit leaves it exposed in Git history; rotate/revoke the key immediately and purge secrets.',
        quizQuestions: [
          {
            prompt: 'What belongs inside `.env.example` committed to version control?',
            options: [
              'Live production passwords',
              'Required variable names with blank/placeholder values and zero real secrets',
              'Customer phone dumps',
              'OAuth refresh tokens',
            ],
            correct: 1,
            explanation: 'Teammates learn required setup keys without risking credential exposure.',
          },
          {
            prompt: 'Setting `verify=False` inside `requests.get()` introduces what risk?',
            options: ['Slower CPU', 'Man-in-the-middle interception via skipped TLS certificate validation', 'Corrupted CSV headers', 'Lower timeout'],
            correct: 1,
            explanation: 'Never disable SSL/TLS verification on production data pipelines.',
          },
          {
            type: 'true_false',
            prompt: 'Deleting a secret key in a follow-up Git commit automatically erases it from prior Git commit history.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Always treat any committed key as compromised and revoke/rotate it immediately.',
          },
        ],
      },
      {
        title: 'Pagination Patterns & Rate-Limit Backoff',
        week: 3,
        content:
          'APIs rarely dump 500,000 rows in one response. Handle all three pagination patterns cleanly: **Page/Offset**, **Cursor/Next-Token** (`while next_cursor:`), and **Link Header**. Put a hard safety cap (e.g., `max_pages = 500`) inside loops so broken API cursors never trigger infinite billing loops!\n\nOn `429` or `502/503/504`, apply **exponential backoff with random jitter** (`base * 2^attempt + uniform(0, 1)`) while honoring any server `Retry-After` header.',
        keyTakeaways:
          'Guard every pagination loop with a `max_pages` safety brake. Use jittered exponential backoff on `429`/`5xx`.',
        quizPrompt: 'Why add small random jitter to exponential backoff waits?',
        quizRubric: 'Prevents dozens of synchronized retried jobs from hammering the API simultaneously ("thundering herd").',
        quizQuestions: [
          {
            prompt: 'Which header tells clients exactly how many seconds to pause after receiving HTTP `429`?',
            options: ['Content-Type', 'Retry-After', 'User-Agent', 'Cache-Control'],
            correct: 1,
            explanation: 'Always prefer the server’s `Retry-After` delay over guessing.',
          },
          {
            prompt: 'What prevents an infinite extraction loop if an API bug repeats the same `next_cursor` forever?',
            options: [
              'Using `while True` with no breaks',
              'Tracking `seen_cursors` + enforcing a sensible `max_pages` limit',
              'Lowering timeout to 0.1s',
              'Disabling logs',
            ],
            correct: 1,
            explanation: 'Loop guards stop runaway API calls and bill spikes.',
          },
          {
            type: 'true_false',
            prompt: 'Offset pagination (`offset=100, limit=50`) can duplicate or skip rows if records insert continuously mid-fetch.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Cursor pagination anchors cleanly to stable row keys/timestamps.',
          },
        ],
      },
      {
        title: 'JSON Flattening & Strict Schema Validation',
        week: 4,
        content:
          'API payloads nest deeply (`order -> customer -> address -> region`). Flatten structured arrays cleanly with **`pd.json_normalize(items, sep="_")`** rather than brittle chained bracket lookups that crash on optional keys.\n\nValidate every record against a typed **Pydantic model** (or explicit schema contract) checking mandatory IDs, non-negative amounts, ISO timestamps, and enum values before loading into warehouse tables.',
        keyTakeaways:
          'Validate untrusted API JSON with typed schemas before writing downstream tables. Route invalid rows to quarantine.',
        quizPrompt: 'Why use `record.get("discount", 0)` or Pydantic defaults rather than `record["discount"]` on optional API fields?',
        quizRubric: 'Missing optional keys raise `KeyError` and crash the entire batch if accessed directly.',
        quizQuestions: [
          {
            prompt: 'Which `pandas` helper flattens nested JSON dictionaries into dot/underscore-separated tabular columns?',
            options: ['pd.read_excel', 'pd.json_normalize', 'pd.cut', 'pd.melt'],
            correct: 1,
            explanation: '`json_normalize` cleanly handles nested objects and metadata arrays.',
          },
          {
            prompt: 'What happens when a schema validator catches unexpected negative `quantity` values before warehouse load?',
            options: [
              'Data silently corrupts BI dashboards',
              'Bad rows are quarantined/flagged immediately with contextual logs',
              'The API rewrites itself',
              'TLS breaks',
            ],
            correct: 1,
            explanation: 'Boundary validation catches upstream API schema changes fast.',
          },
          {
            type: 'true_false',
            prompt: 'External API providers never rename JSON keys or change types without notifying analyst scripts.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Defensive validation catches breaking upstream API drift early.',
          },
        ],
      },
      {
        title: 'Incremental Syncs, State Checkpoints & Atomic Writes',
        week: 5,
        content:
          'Persist the last succeeded high-watermark timestamp in a small state table or JSON checkpoint—updating it **only AFTER** the entire batch validates and commits cleanly!\n\nPrevent half-written files: write new outputs to `report.csv.tmp` first, flush, and call `os.replace("report.csv.tmp", "report.csv")` so downstream BI readers always see either the complete prior version or the complete new version.',
        keyTakeaways:
          'Advance sync watermarks strictly *after* successful write commits. Use atomic temp-file swap for flat-file outputs.',
        quizPrompt: 'If a pipeline crashes halfway through Page 4 of 10, should it advance the `last_sync_ts` checkpoint?',
        quizRubric: 'No! Keep the old checkpoint so the next run cleanly replays missing pages without silent gaps (combined with idempotent upserts).',
        quizQuestions: [
          {
            prompt: 'Why write CSV output to `.tmp` and then `os.replace()` over the target path?',
            options: [
              'Saves disk space',
              'Atomic swap ensures BI tools never ingest a truncated half-written file during execution',
              'Skips UTF-8 encoding',
              'Bypass permissions',
            ],
            correct: 1,
            explanation: 'Atomic rename eliminates read/write race conditions.',
          },
          {
            prompt: 'When is it safe to persist the new incremental watermark timestamp?',
            options: [
              'Before starting the API call',
              'Strictly after all pages are fetched, validated, and committed to storage',
              'After fetching Page 1',
              'Randomly every 10 minutes',
            ],
            correct: 1,
            explanation: 'Early watermark advancement causes permanent silent missing data on mid-job failure.',
          },
          {
            type: 'true_false',
            prompt: 'Combining incremental watermarks with idempotent upsert (`ON CONFLICT DO UPDATE`) handles mid-batch retries safely.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Replaying overlapping windows safely updates existing keys with zero duplicates.',
          },
        ],
      },
      {
        title: 'Scheduling, Observability, Alerts & Runbooks',
        week: 6,
        content:
          'Run automated jobs via deterministic schedulers (cron, GitHub Actions, Airflow/Prefect) pinned to **UTC timestamps** so daylight-saving changes never shift jobs unexpectedly. Emit **structured JSON logs** (`run_id`, `source`, `rows_in`, `rows_out`, `duration_sec`, `status`).\n\nAlert Slack/email on **both failures AND silent zero-row anomalies**, and keep a concise 1-page **Runbook** detailing credentials owner, manual backfill command, and escalation contacts.',
        keyTakeaways:
          'Schedule in UTC, log input/output metrics with `run_id`, and alert on both exceptions and silent stale runs.',
        quizPrompt: 'Name three fields to include in every structured pipeline completion log.',
        quizRubric: '`run_id`, `timestamp_utc`, `rows_fetched`, `rows_upserted`, `rows_rejected`, `duration_seconds`, and `status`.',
        quizQuestions: [
          {
            prompt: 'Why configure scheduled automated pipelines in UTC time?',
            options: [
              'Shorter text',
              'Avoids daylight-saving skips/duplicates and aligns distributed cloud servers cleanly',
              'Faster HTTP requests',
              'Bypasses authentication',
            ],
            correct: 1,
            explanation: 'UTC keeps schedule logs and high-watermarks unambiguous globally.',
          },
          {
            prompt: 'Which failure mode is hardest to spot without proactive freshness monitoring?',
            options: [
              'Immediate loud exception emails',
              'A scheduler silently disabled for 6 days leaving stale dashboards showing old "green" numbers',
              'Syntax errors at startup',
              'Missing library import',
            ],
            correct: 1,
            explanation: 'Dead-man-switch / freshness alerts catch silent non-runs immediately.',
          },
          {
            type: 'true_false',
            prompt: 'Writing a concise manual backfill command in the pipeline runbook speeds recovery after upstream outages.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Parameterizing `--start-date` / `--end-date` makes targeted recovery effortless.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'An API returns HTTP `429 Too Many Requests` with `Retry-After: 8`. Proper client behavior:',
        options: [
          'Retry instantly in a tight loop',
          'Pause at least 8 seconds (+ optional jitter) and retry up to bounded max attempts',
          'Abort permanently forever',
          'Switch `verify=False`',
        ],
        correct: 1,
        explanation: 'Honor server backoff directives cleanly without hammering the endpoint.',
        points: 2,
      },
      {
        prompt: 'Where should live OAuth/API secrets live for an automated GitHub Actions or server script?',
        options: ['Hardcoded inside `config.py`', 'Platform Secret Store / Environment Variables', 'Public README', 'Inside `sample.json`'],
        correct: 1,
        explanation: 'Never store active credentials inside source control.',
        points: 2,
      },
      {
        prompt: 'Which HTTP error family should NEVER be blindly retried because the request itself is invalid?',
        options: ['503 Service Unavailable', '400 Bad Request / 401 Unauthorized', '429 Too Many Requests', '504 Gateway Timeout'],
        correct: 1,
        explanation: 'Client and credential errors need code or key fixes—not automatic retries.',
        points: 2,
      },
      {
        prompt: 'What protects a scheduled pipeline from writing half-complete CSV files read by live dashboards?',
        options: ['Omitting headers', 'Write to `.tmp` file then atomically swap via `os.replace()`', 'Appending without locks', 'Skipping timeouts'],
        correct: 1,
        explanation: 'Atomic file replacement keeps readers strictly on complete snapshots.',
        points: 2,
      },
      {
        prompt: 'When should a pipeline update its persisted `last_sync_ts` high-watermark?',
        options: [
          'Before HTTP requests start',
          'Strictly after full fetch, schema validation, and storage commit succeed',
          'After page 1 succeeds',
          'On every error',
        ],
        correct: 1,
        explanation: 'Updating only after commit prevents silent missing data on mid-job failure.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Adding `seen_cursors` checks and `max_pages` caps blocks runaway infinite pagination loops.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Bounded loops protect quotas and cloud compute budgets.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Disabling TLS verification (`verify=False`) is safe on production API extraction jobs.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Skipping certificate validation exposes credentials and data to interception.',
        points: 1,
      },
    ],
  }),

  // MCOO25: HLT-610
  buildCatalogCourse({
    index: 25,
    courseNumber: 'MCOO25',
    trackCode: 'HLT-610',
    title: 'Healthcare Revenue Cycle & Tariff Ops',
    category: 'Healthcare Operations',
    difficulty: 'advanced',
    durationWeeks: 6,
    priceZmw: 149,
    assessmentPlan: '6 module quizzes + capstone + final (75% 1 attempt)',
    summary:
      'Lead end-to-end hospital revenue cycle operations: charge-master governance, tariff contract modeling, payer mix economics, automated edits, denial prevention, and cash-flow CFO dashboards.',
    checkpointTitle: 'HLT-610 Capstone Revenue Cycle & Tariff Ops Review',
    checkpointKind: 'capstone',
    checkpointQuestions: [
      {
        prompt: 'A hospital generates ZMW 10M gross charges, ZMW 2.5M contractual adjustments, ZMW 0.5M charity care, and collects ZMW 6.3M against remaining allowed revenue. Net Collection Rate (NCR) is:',
        options: ['63%', '75%', '90%', '95%'],
        correct: 2,
        explanation: 'Collectible net allowed = `10 - 2.5 - 0.5 = 7.0M`; `NCR = 6.3 / 7.0 = 90.0%`.',
        points: 2,
      },
      {
        prompt: 'If average daily net patient revenue is ZMW 200,000 and Net Patient AR is ZMW 11M, what is Days in AR (DAR)?',
        options: ['18 days', '45 days', '55 days', '72 days'],
        correct: 2,
        explanation: '`DAR = 11,000,000 / 200,000 = 55 days`.',
        points: 2,
      },
      {
        prompt: 'Which structural control catches "charge leakage" where delivered theater consumables or scans never reach the patient bill?',
        options: [
          'Raising room prices blindly',
          'Daily charge-reconciliation matching clinical/pharmacy dispensing logs against billed invoice lines',
          'Deleting inventory logs',
          'Shortening appeal deadlines',
        ],
        correct: 1,
        explanation: 'Reconciling clinical activity logs to billing captures unbilled high-cost consumables fast.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Reducing Days in AR (DAR) from 65 days to 45 days generates a one-time cash inflow equivalent to 20 days of net patient revenue.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Accelerating collections frees working capital immediately without adding patient volume.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Revenue Cycle Architecture & Payer Mix Strategy',
        week: 1,
        content:
          'Manage the full hospital revenue engine from **Patient Access** -> **Charge Capture & Coding** -> **Claims Submission** -> **Remittance & Reconciliation** -> **Denials/AR Recovery**.\n\nTrack **Payer Mix %** across statutory/national schemes, private insurers, corporate direct-bills, and cash self-pay. Each segment carries distinct **gross-to-net realization, payment speed (DAR), and denial friction**—never evaluate department growth without payer-mix weighting!',
        keyTakeaways:
          'Pair service-line volume growth with payer-mix net realization and DAR so growth does not starve cash flow.',
        quizPrompt: 'Why can a hospital grow total billed revenue 20% while actually suffering WORSE cash liquidity?',
        quizRubric: 'If new volume shifts heavily into slow-paying insurers (DAR > 90 days) or high-denial schemes paying below unit variable cost.',
        quizQuestions: [
          {
            prompt: 'Which metric tracks average days taken to convert net patient services into collected cash?',
            options: ['Clean Claim Rate', 'Days in AR (DAR)', 'Bed Turnover', 'Gross Charge Ratio'],
            correct: 1,
            explanation: '`DAR = Net Patient AR / Average Daily Net Revenue`.',
          },
          {
            prompt: 'Growing volume under a payer reimbursing below variable supply cost causes:',
            options: ['Higher profit', 'Wider operating losses as volume expands', 'Faster cash', 'Zero contractual adjustments'],
            correct: 1,
            explanation: 'Negative unit contribution margin scales losses directly with volume.',
          },
          {
            type: 'true_false',
            prompt: 'Net Patient Service Revenue equals Gross Charges minus contractual discounts and charity/policy adjustments.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Gross charges rarely equal collectible economic revenue.',
          },
        ],
      },
      {
        title: 'Charge Master (CDM) Governance & Charge Capture',
        week: 2,
        content:
          'Your **Charge Description Master (CDM)** maps every billable drug, lab, imaging scan, ward bed-day, and procedure code to prices, GL departments, and payer tariff crosswalks. Run annual CDM audits flagging retired codes, zero-priced items, duplicate entries, and outdated consumable markups.\n\nStop **charge leakage** (services rendered clinically but never posted to the bill) with automated daily reconciliation between **Theater/Pharmacy/Radiology logs** and **posted invoice lines**.',
        keyTakeaways:
          'Audit CDM codes annually and reconcile clinical dispensing logs against billed charges daily to plug silent leakage.',
        quizPrompt: 'Give one concrete example of silent charge leakage in inpatient surgery.',
        quizRubric: 'High-cost orthopedic implants or specialty blood products issued from theater stores but never posted onto the patient’s billing sheet.',
        quizQuestions: [
          {
            prompt: 'What is the Charge Description Master (CDM)?',
            options: [
              'Hospital nurse shift roster',
              'Central catalog mapping billable services/consumables to codes, prices, and revenue departments',
              'Patient feedback box',
              'Building floor plan',
            ],
            correct: 1,
            explanation: 'Accurate CDM setup underpins compliant billing and clean claims.',
          },
          {
            prompt: 'Daily reconciliation between Radiology completed exams and Radiology billed lines directly prevents:',
            options: ['Power outages', 'Revenue charge leakage (unbilled completed services)', 'Overtime', 'Staff leave'],
            correct: 1,
            explanation: 'Catching unbilled exams before discharge protects timely billing and cash.',
          },
          {
            type: 'true_false',
            prompt: 'Allowing every department clerk to invent free-text unmapped billing lines keeps CDM governance clean.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Uncontrolled free-text items trigger payer denials and break tariff crosswalks.',
          },
        ],
      },
      {
        title: 'Payer Contract Modeling & Tariff Margin Audits',
        week: 3,
        content:
          'Before signing or renewing insurer contracts, model the **proposed tariff book** against the past 12 months of **actual service-line claims volume** weighted by real **activity unit costs** (labor, reagents, implants, depreciation). Highlight loss-making bundles (e.g., dialysis, maternity, MRI) before locking 2-year rates.\n\nInclude explicit contractual protections: **prompt-pay interest**, **maximum timely-filing window (`≥ 90–120 days`)**, **annual inflation/FX indexation**, and **written audit dispute limits**.',
        keyTakeaways:
          'Model payer tariff proposals against historical claim mix × true unit cost before signing. Negotiate prompt-pay and indexation clauses.',
        quizPrompt: 'Why test a proposed flat 5% insurer tariff increase against *specific service-line mix* rather than accepting blindly?',
        quizRubric: 'If consumables/implants inflated 18% on high-volume procedures while unused services rose 10%, average net margin still collapses.',
        quizQuestions: [
          {
            prompt: 'Which contract clause protects hospitals when insurers delay paying clean claims beyond 45–60 days?',
            options: ['Confidentiality notice', 'Prompt-pay SLA with late-payment interest penalties', 'Branding rule', 'Parking waiver'],
            correct: 1,
            explanation: 'Enforceable payment timelines safeguard facility liquidity.',
          },
          {
            prompt: 'Modeling proposed payer tariffs against trailing 12-month claim utilization reveals:',
            options: [
              'True weighted net revenue impact and underwater service lines prior to signing',
              'Office rent',
              'Wifi bandwidth',
              'Employee birthdays',
            ],
            correct: 0,
            explanation: 'Mix-weighted simulation prevents margin erosion hidden in headline average rates.',
          },
          {
            type: 'true_false',
            prompt: 'Comparing total collections strictly against contracted allowed amounts isolates true collection performance from negotiated discounts.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'That ratio defines Net Collection Rate (NCR).',
          },
        ],
      },
      {
        title: 'Underpayment Detection & Payment Variance Recovery',
        week: 4,
        content:
          'Load contracted **Tariff Rules** directly into the billing system’s **Contract Modeling Engine** so every remitted insurer payment (`ERA`) is compared line-by-line against expected allowed amount automatically.\n\nBatch small variances per payer into periodic **Recovery Schedules** instead of chasing single ZMW 40 lines manually—and escalate systematic tariff misloads (e.g., an insurer failing to update a renewed rate table on Jan 1) directly to payer contracting leads.',
        keyTakeaways:
          'Detect silent payer underpayments automatically on every remittance. Escalate systemic payer rate-table errors in batches.',
        quizPrompt: 'An insurer forgets to load a renewed 2026 tariff (+8%) for 400 clinic visits. How should Revenue Cycle respond?',
        quizRubric: 'Quantify total batch variance, attach signed renewal tariff effective date, submit one consolidated payer adjustment claim, and re-verify live rate loading.',
        quizQuestions: [
          {
            prompt: 'Systematically comparing insurer remittances against contracted expected amounts targets:',
            options: ['Staff bonuses', 'Silent payer underpayments and misloaded fee schedules', 'Charity care expansion', 'Building depreciation'],
            correct: 1,
            explanation: 'Automated variance checks recover 1–3% of net revenue commonly leaked unchallenged.',
          },
          {
            prompt: 'Why batch low-dollar identical payer underpayments into a single quarterly demand file?',
            options: [
              'To lose track of receipts',
              'To recover significant aggregate sums efficiently without spending more staff labor per claim than recovered',
              'To violate filing rules',
              'To hide GL accounts',
            ],
            correct: 1,
            explanation: 'Batch recovery maximizes net yield per recovery-analyst hour.',
          },
          {
            type: 'true_false',
            prompt: 'Unchallenged short-pays often become permanent uncollectible write-offs once contract dispute windows expire.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Track dispute aging proactively inside the contract SLA window.',
          },
        ],
      },
      {
        title: 'Denial Prevention Architecture & Automated Workqueues',
        week: 5,
        content:
          'Replace ad-hoc inbox chasing with **segmented automated workqueues**: prioritize high-dollar claims nearing timely-filing cutoffs first, separate **Registration/Auth** queues from **Coding** queues and **Payer Dispute** queues.\n\nHold a bi-weekly **Denials Prevention Committee** bringing Nursing, Admissions, Coding, Pharmacy, and Finance together—root-cause metrics change only when upstream clinical/front-desk teams see the real cost of missing consents, illegible notes, or unapproved admissions.',
        keyTakeaways:
          'Route workqueues by dollar value × deadline urgency. Share root-cause scorecards with upstream clinics and admissions.',
        quizPrompt: 'Which two dimensions should rank claims inside a back-end AR follow-up workqueue?',
        quizRubric: 'Dollar value exposed and proximity to payer timely-filing / appeal deadline.',
        quizQuestions: [
          {
            prompt: 'Why include admissions nurses and clinicians in a Denial Prevention Committee?',
            options: [
              'To blame staff publicly',
              'Because pre-auth, eligibility, and clinical documentation errors originate upstream during care delivery',
              'To remove coding teams',
              'To raise gross charges',
            ],
            correct: 1,
            explanation: 'Cross-functional feedback closes the loop between documentation and reimbursement.',
          },
          {
            prompt: 'Which claim belongs at the VERY TOP of an appeal specialist’s morning queue?',
            options: [
              'ZMW 200 duplicate note with 110 days left',
              'ZMW 85,000 inpatient denial with 5 business days remaining before appeal cutoff',
              'Already paid claim',
              'Cash receipt',
            ],
            correct: 1,
            explanation: 'Risk-adjusted triage maximizes saved revenue per working hour.',
          },
          {
            type: 'true_false',
            prompt: 'Tracking **Discharged Not Final Billed (DNFB)** days reveals bottlenecks waiting on physician summaries or coding before submission.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Low DNFB accelerates cash inflow and keeps claims clear of timely-filing cliffs.',
          },
        ],
      },
      {
        title: 'Executive CFO Revenue Cycle Scorecard & Cash Forecasting',
        week: 6,
        content:
          'Manage the hospital revenue cycle with a concise **6-KPI Executive Scorecard**:\n1. **Net Collection Rate (`NCR ≥ 95%`)**\n2. **Clean Claim Rate (`CCR ≥ 95%`)**\n3. **Days in AR (`DAR ≤ 40–45 days`)**\n4. **Initial Denial Rate (`< 5%`)**\n5. **DNFB Days (`≤ 4 days`)**\n6. **AR > 90 Days Aging (`< 15%`)**\n\nForecast rolling **13-week cash receipts** directly from historical **payer collection curves** (`% paid in 30/60/90 days`)—never assume 100% of monthly revenue turns into cash the same month!',
        keyTakeaways:
          'Anchor CFO liquidity planning on a 6-KPI scorecard and payer-specific 30/60/90 collection curves.',
        quizPrompt: 'A hospital improves DAR from 60 days to 42 days on ZMW 150,000/day net revenue. Calculate the one-time cash unlocked.',
        quizRubric: '`(60 - 42) days × ZMW 150,000 = 18 × 150,000 = ZMW 2,700,000` cash released!',
        quizQuestions: [
          {
            prompt: 'Reducing Days in AR by 10 days at ZMW 120,000 average daily net revenue unlocks approximately:',
            options: ['ZMW 120,000', 'ZMW 600,000', 'ZMW 1,200,000', 'ZMW 2,400,000'],
            correct: 2,
            explanation: '`10 days × ZMW 120,000/day = ZMW 1,200,000` one-time working capital inflow.',
          },
          {
            prompt: 'What does DNFB (Discharged Not Final Billed) track?',
            options: [
              'Utility bills overdue',
              'Value/days of discharged patient encounters stalled before claim submission',
              'Approved charity care',
              'Staff annual leave',
            ],
            correct: 1,
            explanation: 'DNFB delays cash start clocks and erodes timely-filing headroom.',
          },
          {
            type: 'true_false',
            prompt: 'Rolling 13-week cash forecasts should apply payer-specific historical payment lag curves rather than flat cash=revenue assumptions.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Different insurers and cash patients settle on markedly different schedules.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Gross Charges = 20M; Contractual Discounts = 5M; Charity Care = 1M; Cash Collected = 13.3M. Compute Net Collection Rate:',
        options: ['66.5%', '88.7%', '95.0%', '98.0%'],
        correct: 2,
        explanation: 'Allowed collectible = `20 - 5 - 1 = 14M`; `NCR = 13.3 / 14 = 95.0%`.',
        points: 2,
      },
      {
        prompt: 'Net AR = ZMW 8M; Avg Daily Net Revenue = ZMW 160,000. Days in AR equals:',
        options: ['20 days', '40 days', '50 days', '64 days'],
        correct: 2,
        explanation: '`8,000,000 / 160,000 = 50 days`.',
        points: 2,
      },
      {
        prompt: 'Lowering DAR from 55 days to 40 days at ZMW 100,000/day net revenue releases cash equal to:',
        options: ['ZMW 150,000', 'ZMW 1,500,000', 'ZMW 4,000,000', 'ZMW 5,500,000'],
        correct: 1,
        explanation: '`15 days × 100,000 = ZMW 1,500,000`.',
        points: 2,
      },
      {
        prompt: 'Reconciling theater implant dispensing logs against posted patient bills directly eliminates:',
        options: ['Prompt-pay interest', 'Charge leakage (unbilled delivered consumables)', 'Bed capacity limits', 'Inflation'],
        correct: 1,
        explanation: 'Clinical-to-billing reconciliation catches omitted high-cost consumables.',
        points: 2,
      },
      {
        prompt: 'Which queue item deserves FIRST action each morning?',
        options: [
          'ZMW 300 soft denial with 95 days remaining',
          'ZMW 120,000 surgical denial with 4 days left before appeal cutoff',
          'Paid remittance archival',
          'Closed cash receipt',
        ],
        correct: 1,
        explanation: 'High dollar exposure near permanent filing deadline maximizes protected revenue.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Signing multi-year insurer tariffs without modeling trailing 12-month claim mix risks locking underwater procedure rates.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Always simulate proposed tariff schedules against real utilization and unit costs.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Discharged Not Final Billed (DNFB) tracks patient claims already paid in full.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'DNFB tracks completed encounters stalled *before* claim submission.',
        points: 1,
      },
    ],
  }),
];

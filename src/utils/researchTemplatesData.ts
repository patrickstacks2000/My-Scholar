import type { ResearchTemplate } from './research';

export interface OutlineHeading {
  title: string;
  level: number;
}

export function extractTopicsAndSubtopics(markdown: string): OutlineHeading[] {
  if (!markdown) return [];
  const lines = markdown.split('\n');
  const headings: OutlineHeading[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('### ')) {
      headings.push({ title: trimmed.replace(/^###\s+/, '').trim(), level: 3 });
    } else if (trimmed.startsWith('## ')) {
      headings.push({ title: trimmed.replace(/^##\s+/, '').trim(), level: 2 });
    } else if (trimmed.startsWith('# ')) {
      headings.push({ title: trimmed.replace(/^#\s+/, '').trim(), level: 1 });
    }
  }
  return headings;
}

export const STARTER_RESEARCH_TEMPLATES: ResearchTemplate[] = [
  {
    id: 'builtin-dissertation',
    slug: 'standard-dissertation-5-chapter',
    title: '5-Chapter Academic Dissertation Structure',
    category: 'dissertation',
    summary:
      'Complete undergraduate and postgraduate academic dissertation blueprint featuring formal preliminary pages, comprehensive 5-chapter numbered topics and subtopics, conceptual matrices, sampling rigor, and scholarly back matter.',
    default_methodology: 'mixed_methods',
    locale: 'en',
    sections: [
      {
        section_key: 'preliminary_pages',
        title: 'Preliminary Pages & Front Matter',
        starter_md: `# TITLE OF THE DISSERTATION

*A Dissertation Submitted to the School of Postgraduate / Undergraduate Studies in Partial Fulfilment of the Requirements for the Degree of [Degree Name] at [Institution Name]*

---

## DECLARATION OF AUTHORSHIP
I, **[Student Full Name]**, declare that this dissertation entitled *"**[Full Title of Study]**"* is my original work. It has not been submitted previously in whole or in part for any degree, diploma, or other academic qualification at this or any other higher learning institution. All secondary sources, published literature, citations, and empirical materials used have been duly acknowledged and referenced in accordance with academic standards.

**Student Signature:** ___________________________  
**Date:** ___________________________  

---

## DEDICATION
*Dedicate your dissertation to individuals, mentors, family, or institutions that inspired and supported your academic journey.*

---

## ACKNOWLEDGEMENTS
Express gratitude to academic supervisors, department faculty, funding bodies, participating organizations, study respondents, and loved ones who facilitated this research.

---

## EXECUTIVE ABSTRACT
- **Context & Background:** (State the core academic and socio-economic problem in 2–3 sentences)
- **Primary Objective & Research Questions:** (Summarize general and specific aims)
- **Methodology & Design:** (Highlight study design, target population, sample size, sampling techniques, and analytical software/tests)
- **Key Findings:** (Report primary quantitative metrics and qualitative empirical themes)
- **Conclusions & Core Contribution:** (Summarize the main scholarly insight and practical contribution)
- **Actionable Recommendations:** (Key takeaways for policy, industry, or practice)

**Keywords:** *Keyword 1, Keyword 2, Keyword 3, Keyword 4, Keyword 5*

---

## TABLE OF CONTENTS
- **Declaration of Authorship**
- **Dedication & Acknowledgements**
- **Executive Abstract**
- **Chapter 1: Introduction and Background**
  - 1.1 Chapter Overview
  - 1.2 Background to the Study
  - 1.3 Statement of the Problem
  - 1.4 Research Objectives (General & Specific)
  - 1.5 Research Questions & Hypotheses
  - 1.6 Significance and Justification of the Study
  - 1.7 Scope and Delimitations
  - 1.8 Limitations and Mitigations
  - 1.9 Operational Definition of Terms
- **Chapter 2: Literature Review and Conceptual Framework**
  - 2.1 Chapter Overview
  - 2.2 Theoretical Framework
  - 2.3 Empirical Literature Review (Global, Regional, Local)
  - 2.4 Critical Synthesis & Research Gap Analysis
  - 2.5 Conceptual Framework & Hypothesized Linkages
- **Chapter 3: Research Methodology and Empirical Design**
  - 3.1 Chapter Overview
  - 3.2 Research Philosophy & Epistemology
  - 3.3 Research Design & Approach
  - 3.4 Target Population & Study Setting
  - 3.5 Sample Size Determination & Sampling Techniques
  - 3.6 Data Collection Instruments (Primary & Secondary)
  - 3.7 Pilot Testing, Reliability & Validity / Trustworthiness
  - 3.8 Data Analysis Procedures & Software
  - 3.9 Ethical Considerations & Clearances
- **Chapter 4: Presentation, Analysis and Discussion of Findings**
  - 4.1 Chapter Overview
  - 4.2 Response Rate & Participant Demographics
  - 4.3 Empirical Findings on Objective 1
  - 4.4 Empirical Findings on Objective 2
  - 4.5 Empirical Findings on Objective 3
  - 4.6 Triangulation & Comparative Discussion
- **Chapter 5: Summary, Conclusions and Recommendations**
  - 5.1 Chapter Overview
  - 5.2 Summary of Key Empirical Findings
  - 5.3 Scholarly & Practical Conclusions
  - 5.4 Strategic Recommendations (Policy, Industry, Community)
  - 5.5 Theoretical & Methodological Contributions
  - 5.6 Directions for Future Research
- **References**
- **Appendices**

---

## LIST OF TABLES & FIGURES
- Table 1.1: Research Objectives vs Research Questions Matrix
- Table 2.1: Summary of Empirical Literature and Identified Research Gaps
- Table 3.1: Target Population and Sample Size Distribution
- Table 4.1: Demographic Characteristics of Study Respondents
- Figure 2.1: Conceptual Framework Diagram

---

## LIST OF ABBREVIATIONS & ACRONYMS
- **ANOVA:** Analysis of Variance
- **CSO:** Central Statistical Office / Civil Society Organization
- **IRB:** Institutional Review Board
- **MoH / MoE:** Ministry of Health / Ministry of Education
- **NGO:** Non-Governmental Organization
- **SPSS:** Statistical Package for the Social Sciences
- **ZMW:** Zambian Kwacha
`,
      },
      {
        section_key: 'ch1_introduction',
        title: 'Chapter 1: Introduction & Contextual Framework',
        starter_md: `## 1.1 Chapter Overview
Introduce the focus of the study, outline the broader academic discipline, and state the structure of this opening chapter.

## 1.2 Background to the Study
Provide a well-contextualized background tracing the historical, theoretical, and practical evolution of the phenomenon under investigation.

### 1.2.1 Global and Macro-Level Perspective
- Examine international trends, global scholarship, and multilateral empirical data regarding the research problem.
- Cite landmark global studies, international conventions, and comparative cross-country evidence.

### 1.2.2 Regional and Continental Perspective
- Situate the study within the regional African or continental context.
- Analyze institutional, structural, socio-economic, and cultural dynamics shared across the region.

### 1.2.3 Local, National, and Institutional Setting
- Examine the local context (e.g. Zambia / Lusaka / target university or sector).
- Highlight national policy frameworks, regulatory environments, local baseline data, and immediate community realities.

## 1.3 Statement of the Problem
- Articulate the core problem with empirical clarity: what is currently failing, unknown, inefficient, or contradictory?
- Contrast the *ideal state* with the *current reality*.
- State the scholarly, economic, or social consequences if this problem remains unaddressed.

## 1.4 Objectives of the Study

### 1.4.1 General / Broad Objective
State the overarching purpose of this research in a clear, declarative sentence.

### 1.4.2 Specific Research Objectives
1. To examine...
2. To assess the impact of...
3. To determine the relationship between...
4. To establish actionable strategies for...

## 1.5 Research Questions and Hypotheses

### 1.5.1 Research Questions
1. What is the extent of...?
2. How does [Variable X] influence [Variable Y] within...?
3. What are the key bottlenecks affecting...?

### 1.5.2 Research Hypotheses (For Quantitative / Mixed-Methods Studies)
- **H0_1 (Null):** There is no statistically significant relationship between [Variable A] and [Variable B].
- **H1_1 (Alternative):** There is a statistically significant relationship between [Variable A] and [Variable B].

## 1.6 Significance and Justification of the Study

### 1.6.1 Contribution to Academic Literature
Demonstrate how this research resolves theoretical ambiguities, extends existing paradigms, or provides novel empirical evidence.

### 1.6.2 Value to Policy Makers and Government
Detail actionable insights relevant for ministry guidelines, national development goals, and legislative reform.

### 1.6.3 Practical Benefits for Industry and Communities
Explain how practitioners, non-governmental actors, students, or local communities can leverage these findings.

## 1.7 Scope and Delimitations of the Study
- **Geographical / Spatial Scope:** Geographical boundaries and reasons for site selection.
- **Content / Thematic Scope:** Specific sub-fields, variables, and theoretical dimensions covered.
- **Target Population Scope:** Categories of respondents included and excluded.
- **Time Horizon:** Timeframe covered by historical data or primary fieldwork.

## 1.8 Limitations of the Study and Methodological Mitigations
- Acknowledge potential constraints (e.g., sample access, resource limitations, self-reporting bias).
- Document deliberate mitigation strategies employed to protect internal and external validity.

## 1.9 Operational Definition of Key Terms
Define specialized terminology strictly as utilized within the context of this study:
- **Term 1:** Operational definition with citations.
- **Term 2:** Operational definition with citations.
- **Term 3:** Operational definition with citations.

## 1.10 Chapter Summary and Organization of the Dissertation
Summarize the foundational premises established in Chapter 1 and provide a transition outline into Chapter 2 (Literature Review).
`,
      },
      {
        section_key: 'ch2_literature_review',
        title: 'Chapter 2: Literature Review & Conceptual Synthesis',
        starter_md: `## 2.1 Chapter Overview
Outline the structure of the literature review, search strategy, academic databases consulted, and criteria for inclusion/exclusion of sources.

## 2.2 Theoretical Framework
Root the study in proven, peer-reviewed academic theories that explain the phenomena under study.

### 2.2.1 Primary Theoretical Paradigm
- **Name of Theory:** (e.g., Human Capital Theory / Resource-Based View / Social Exchange Theory / Technology Acceptance Model)
- **Proponents and Origin:** (Original theorists, year, and historical development)
- **Core Tenets and Assumptions:** (What does the theory assert?)
- **Relevance and Application:** (How does this theory directly inform the variables and hypotheses of this study?)

### 2.2.2 Supporting / Complementary Theories
- Discuss secondary theories that explain complementary dimensions or resolve shortcomings of the primary theory.

## 2.3 Empirical Literature Review (Organized by Research Objectives)

### 2.3.1 Empirical Evidence on Objective 1: [Insert Topic / Theme]
- Review previous empirical research chronologically and methodologically.
- Compare findings from developed vs emerging economies.
- Identify agreements and contested conclusions in literature.

### 2.3.2 Empirical Evidence on Objective 2: [Insert Topic / Theme]
- Critically evaluate peer-reviewed articles, institutional reports, and field investigations.
- Discuss sample sizes, statistical methodologies, and contextual differences in previous studies.

### 2.3.3 Empirical Evidence on Objective 3: [Insert Topic / Theme]
- Analyze national and local case studies, baseline reports, and localized empirical studies.
- Highlight institutional factors unique to the domestic research environment.

## 2.4 Critical Evaluation and Research Gap Analysis
Synthesize the limitations of prior scholarship:
- **Methodological Gaps:** (e.g. Over-reliance on cross-sectional surveys, lack of mixed-methods triangulation)
- **Conceptual Gaps:** (e.g. Omission of mediating variables such as digital literacy or organizational culture)
- **Geographical & Contextual Gaps:** (e.g. Scarcity of empirical studies in Sub-Saharan African contexts)

| Author & Year | Study Focus & Context | Methodology Employed | Key Findings | Unresolved Research Gap |
| --- | --- | --- | --- | --- |
| Author A (2023) | Global survey across 12 countries | Quantitative survey (N=450) | Significant positive correlation | Did not examine developing market constraints |
| Author B (2024) | Regional African case study | Qualitative interviews (N=24) | Institutional bottlenecks identified | Lacked statistical generalizability |

## 2.5 Conceptual Framework

### 2.5.1 Narrative Description of the Conceptual Model
Explain how the independent variables interact with mediating, moderating, and dependent variables.

### 2.5.2 Variable Operationalization Matrix
- **Independent Variables (IV):** (e.g., Resource Allocation, Training Frequency, Policy Support)
- **Moderating / Mediating Variables (MV):** (e.g., Institutional Governance, Socio-Economic Status)
- **Dependent Variables (DV):** (e.g., Academic Achievement, Operational Efficiency, Program Sustainability)

### 2.5.3 Hypothesized Linkages
Detail the expected directional relationships (positive, negative, non-linear) between variables.

## 2.6 Chapter Summary
Recap the theoretical and empirical synthesis, reaffirming how the identified gap justifies the methodology presented in Chapter 3.
`,
      },
      {
        section_key: 'ch3_methodology',
        title: 'Chapter 3: Research Methodology & Empirical Design',
        starter_md: `## 3.1 Chapter Overview
Provide an overview of the methodological choices, research philosophy, study design, instruments, sampling procedures, and ethical standards adhered to in this study.

## 3.2 Research Philosophy and Epistemological Paradigm
- State and justify the research paradigm:
  - **Positivism:** Objective reality, quantitative measurement, hypothesis testing.
  - **Interpretivism:** Subjective reality, qualitative understanding, constructivist meaning.
  - **Pragmatism:** Practical problem-solving, mixed-methods integration, pluralistic data.
- Explain why this stance is the most rigorous choice for the research objectives.

## 3.3 Research Design and Approach
- Specify the study design:
  - **Quantitative:** Descriptive cross-sectional survey, correlational, or quasi-experimental.
  - **Qualitative:** Case study, phenomenological, or grounded theory.
  - **Mixed-Methods:** Convergent parallel (QUAN + QUAL) or explanatory sequential (QUAN -> qual).
- Justify why this design answers the research questions effectively.

## 3.4 Study Site and Geographic Setting
- Detail the physical, geographical, and institutional setting of the fieldwork.
- Justify the choice of location (accessibility, density of target phenomena, relevance).

## 3.5 Target Population and Accessible Population
- Define the universal target population (e.g., all registered final-year undergraduate students in Lusaka).
- State the accessible sampling frame from which participants were selected.

## 3.6 Sample Size Determination and Sampling Techniques

### 3.6.1 Sample Size Calculation
- State formula used (e.g. Yamane’s formula: n = N / [1 + N(e)^2] at 95% confidence level, e = 0.05, or Cochran's formula).
- Provide calculation breakdown from total population (N) to required sample size (n).

### 3.6.2 Sampling Techniques
- **Probability Sampling:** Stratified random sampling or systematic sampling for survey respondents.
- **Non-Probability Sampling:** Purposive or snowball sampling for key informant interviews.
- Document selection criteria for inclusion and exclusion.

| Respondent Category | Target Population (N) | Sample Size (n) | Sampling Technique |
| --- | --- | --- | --- |
| Senior Administrators / Deans | 15 | 8 | Purposive Sampling |
| Lecturers / Academic Staff | 120 | 45 | Stratified Random Sampling |
| Students / Scholars | 1,200 | 290 | Systematic Random Sampling |
| **Total** | **1,335** | **343** | **Mixed Multi-Stage** |

## 3.7 Data Collection Instruments and Fieldwork Protocols

### 3.7.1 Primary Data Instruments
- **Structured Survey Questionnaires:** Likert-scale questions, demographic profile, objective-based sections.
- **Semi-Structured Interview Guides:** Open-ended probing questions for key informants.
- **Direct Observation Checklists:** Objective criteria for field inspections.

### 3.7.2 Secondary Data Sources
- Academic literature, ministry whitepapers, institutional archival records, and national statistical datasets.

### 3.7.3 Pilot Testing & Pre-Testing Procedures
- Details of pre-test sample (typically 10% of total sample size).
- Adjustments made to wording, question clarity, and timing following the pilot.

## 3.8 Psychometric Rigor, Reliability and Validity

### 3.8.1 Reliability (Quantitative) / Dependability (Qualitative)
- Internal consistency measurement via **Cronbach’s Alpha** (target threshold >= 0.70).
- Inter-rater agreement and qualitative audit trails.

### 3.8.2 Validity (Quantitative) / Trustworthiness (Qualitative)
- **Content & Face Validity:** Evaluated by subject-matter faculty and peer reviewers.
- **Construct Validity:** Alignment with operational definitions in literature.
- **Qualitative Rigor:** Credibility (member checking), Transferability (thick description), Confirmability (reflexive logs).

## 3.9 Data Analysis Procedures and Software Specifications
- **Quantitative Data Analysis:**
  - Data cleaning, coding, normality tests, and descriptive statistics (mean, standard deviation, frequencies).
  - Inferential statistics (Pearson correlation, multiple linear regression, Chi-Square, ANOVA) executed via SPSS / R / Python.
- **Qualitative Data Analysis:**
  - Verbatim audio transcription, data familiarization, open and axial coding, and thematic analysis using NVivo / Atlas.ti.
- **Data Integration Protocol (For Mixed-Methods):** Side-by-side joint display matrices comparing survey metrics with interview narratives.

## 3.10 Ethical Considerations and Clearances
- **Informed Consent:** Voluntary participation agreement signed prior to data collection.
- **Confidentiality & Anonymity:** De-identification of respondent identities and encrypted cloud storage.
- **Institutional Clearance:** Approval from the University Ethics Committee / National Research Authority.
- **Protection of Vulnerable Groups & Right of Withdrawal:** Participants informed of unconditional right to exit.

## 3.11 Methodological Limitations and Chapter Summary
Document unavoidable methodological constraints and transition to Chapter 4 findings.
`,
      },
      {
        section_key: 'ch4_findings',
        title: 'Chapter 4: Data Presentation, Analysis & Discussion of Findings',
        starter_md: `## 4.1 Chapter Overview
Provide an overview of the empirical findings presented, highlighting the linkage between data collection, research objectives, and theoretical frameworks.

## 4.2 Response Rate and Participant Demographics

### 4.2.1 Survey Response Rate
- Total questionnaires distributed, completed, and returned.
- Usable response rate percentage (e.g. 312 out of 343 questionnaires = 90.9% response rate).
- Non-response bias evaluation.

### 4.2.2 Demographic and Profile Characteristics of Respondents
- Gender distribution, age brackets, academic discipline, years of experience, and institutional affiliation.

| Characteristic | Category | Frequency (f) | Percentage (%) |
| --- | --- | --- | --- |
| Gender | Male | 165 | 52.9% |
| | Female | 147 | 47.1% |
| Level of Study | Undergraduate | 210 | 67.3% |
| | Postgraduate | 102 | 32.7% |
| Years of Experience | < 2 years | 68 | 21.8% |
| | 2–5 years | 144 | 46.2% |
| | > 5 years | 100 | 32.0% |

## 4.3 Presentation and Analysis of Findings by Research Objective

### 4.3.1 Findings on Research Objective 1: [Insert Objective Title]
- **Descriptive Statistics:** Present frequency distribution, mean scores, and standard deviations.
- **Qualitative Themes:** Incorporate verbatim respondent quotes illustrating lived experiences and context.
- **Synthesized Analysis:** Interpret what the statistical trends and narrative voices indicate.

### 4.3.2 Findings on Research Objective 2: [Insert Objective Title]
- **Detailed Empirical Results:** Tables, cross-tabulations, and categorical breakdowns.
- **Key Patterns:** Identify disparities across demographic or institutional subgroups.
- **Qualitative Triangulation:** Excerpts from key informant interviews confirming or disputing survey metrics.

### 4.3.3 Findings on Research Objective 3: [Insert Objective Title]
- **Empirical Evidence & Statistical Tests:** Correlation coefficients, regression weights (Beta, R^2, p-values).
- **Hypothesis Testing Results:** Explicitly accept or reject null hypotheses (H0) with significance thresholds (p < 0.05).

| Hypothesis | Path / Relationship | Beta (β) | t-value | p-value | Empirical Decision |
| --- | --- | --- | --- | --- | --- |
| H1 | Digital Tools -> Academic Performance | 0.428 | 5.82 | p < 0.001 | Supported |
| H2 | Institutional Support -> Student Engagement | 0.312 | 4.11 | p < 0.01 | Supported |

## 4.4 Presentation and Analysis of Secondary / Documentary Data
- Integrate institutional metrics, financial indicators, and historical trend data.
- Contrast primary respondent feedback against official administrative reports.

## 4.5 Critical Discussion of Findings and Triangulation with Literature

### 4.5.1 Corroboration with Extant Literature and Theories
- Contrast current findings with previous scholarship reviewed in Chapter 2.
- Explain how current evidence validates or reinforces theoretical predictions.

### 4.5.2 Divergent Findings and Novel Empirical Discoveries
- Highlight areas where results contradict expectations or earlier literature.
- Discuss contextual, cultural, or institutional factors explaining novel outcomes.

## 4.6 Chapter Summary
Synthesize the primary empirical takeaways of Chapter 4, setting up the summary, conclusions, and recommendations in Chapter 5.
`,
      },
      {
        section_key: 'ch5_conclusion',
        title: 'Chapter 5: Summary, Conclusions & Actionable Recommendations',
        starter_md: `## 5.1 Chapter Overview
Provide a concise synthesis of the dissertation, summarizing the study’s journey from problem definition through empirical investigation.

## 5.2 Summary of Key Empirical Findings

### 5.2.1 Summary on Objective 1
Recap the core empirical discoveries regarding Objective 1.

### 5.2.2 Summary on Objective 2
Recap the core empirical discoveries regarding Objective 2.

### 5.2.3 Summary on Objective 3
Recap the core empirical discoveries regarding Objective 3, including confirmed hypotheses.

## 5.3 Scholarly and Empirical Conclusions
- Draw overarching academic conclusions based strictly on the empirical data gathered.
- Answer the primary research question definitively.
- Address the wider implications for the academic field.

## 5.4 Strategic Recommendations

### 5.4.1 Policy Recommendations for Government and Regulators
- Specific, actionable policy measures for national ministries, regulatory councils, and funding agencies.
- Resource allocation and statutory reforms required.

### 5.4.2 Institutional Recommendations for Universities and Industry Leaders
- Internal management guidelines, curriculum adjustments, and technological adoption frameworks.
- Capacity-building programs and staff development recommendations.

### 5.4.3 Practical Recommendations for Practitioners, NGOs and Community Partners
- Ground-level operational workflows and community engagement interventions.

## 5.5 Theoretical, Methodological, and Practical Contributions
- **Theoretical Contribution:** How this study refines or extends established theory.
- **Methodological Contribution:** Innovative sampling, instrument design, or analytical triangulation.
- **Practical Contribution:** Immediate real-world problem-solving value.

## 5.6 Delimitations and Critical Study Limitations
Provide a transparent, reflexive assessment of the study's boundaries and unavoidable limitations.

## 5.7 Clear Suggestions for Future Research Agenda
1. **Longitudinal Studies:** Recommend future panel designs tracking outcomes over multiple academic cycles.
2. **Geographical Expansion:** Propose expanding the sample to rural and cross-border jurisdictions.
3. **Investigation of Mediating Variables:** Suggest examining emergent variables uncovered during fieldwork.

## 5.8 Concluding Remarks
Final scholarly closing statement encapsulating the lasting impact of the research.
`,
      },
      {
        section_key: 'references',
        title: 'References & Scholarly Bibliography',
        starter_md: `## Scholarly References (Formatted in APA 7th Edition / Harvard Style)

### I. Books and Academic Monographs
- Creswell, J. W., & Creswell, J. D. (2018). *Research design: Qualitative, quantitative, and mixed methods approaches* (5th ed.). SAGE Publications.
- Saunders, M., Lewis, P., & Thornhill, A. (2019). *Research methods for business students* (8th ed.). Pearson Education.

### II. Peer-Reviewed Journal Articles
- Banda, C., & Phiri, M. (2023). Digital learning adoption in higher education institutions: An empirical analysis of student satisfaction in Sub-Saharan Africa. *African Journal of Educational Management*, 14(2), 112–129. https://doi.org/10.1016/j.ajed.2023.04.008
- Mwanza, T., Tembo, K., & Mukomena, P. (2024). Mixed-methods investigation into student retention and financial aid structures in Zambian universities. *Journal of Academic Development*, 29(1), 45–62.

### III. Institutional, Governmental and Multilateral Policy Reports
- Ministry of Technology and Science. (2023). *National digital transformation strategy 2023–2026*. Government of the Republic of Zambia.
- UNESCO. (2022). *Global education monitoring report: Inclusion and technology in emerging economies*. United Nations Educational, Scientific and Cultural Organization.

### IV. Primary Research Data, Interviews and Legal Instruments
- Higher Education Act No. 4 of 2013, Laws of Zambia (2013).
- Primary Survey Dataset (2026). MyScholar Academic Research Archive, Study ID: ZM-LUS-2026-004.
`,
      },
      {
        section_key: 'appendices',
        title: 'Appendices & Research Protocols',
        starter_md: `## Appendices

### APPENDIX A: PARTICIPANT INFORMATION SHEET & INFORMED CONSENT FORM
- Official introductory statement detailing the purpose of the study.
- Affirmation that participation is voluntary and participants may withdraw at any time without penalty.
- Confidentiality statement ensuring anonymity.
- Participant signature block.

### APPENDIX B: STRUCTURED SURVEY QUESTIONNAIRE
- **Section 1:** Demographic and Background Information.
- **Section 2:** Likert-scale questions on [Research Objective 1] (1 = Strongly Disagree to 5 = Strongly Agree).
- **Section 3:** Likert-scale questions on [Research Objective 2].
- **Section 4:** Evaluative questions on [Research Objective 3].

### APPENDIX C: KEY INFORMANT INTERVIEW GUIDE
- Qualitative semi-structured probing questions for institutional leaders, lecturers, and experts.

### APPENDIX D: INSTITUTIONAL ETHICAL CLEARANCE APPROVAL LETTER
- Attach ethics clearance reference number, issuing university committee, and date of approval.

### APPENDIX E: INSTITUTIONAL INTRODUCTORY PERMISSION LETTER
- Official letter from department head granting permission to conduct fieldwork at target sites.
`,
      },
    ],
  },
  {
    id: 'builtin-thesis',
    slug: 'postgraduate-thesis-outline',
    title: 'Postgraduate Master’s & Doctoral Thesis Blueprint',
    category: 'thesis',
    summary:
      'Advanced doctoral and postgraduate thesis framework featuring comprehensive epistemological stances, advanced sampling matrices, multi-tiered thematic synthesis, theoretical contributions, and policy transferability.',
    default_methodology: 'mixed_methods',
    locale: 'en',
    sections: [
      {
        section_key: 'front_matter',
        title: 'Preliminary Pages & Academic Declaration',
        starter_md: `# POSTGRADUATE THESIS TITLE

## ACADEMIC DECLARATION
I declare that this thesis represents my independent scholarly research conducted under academic supervision at [Institution Name].

## EXECUTIVE SUMMARY & ABSTRACT (350 WORDS)
Structured abstract covering Epistemic Stance, Central Problem, Methodological Rigor, Empirical Findings, Theoretical Innovations, and Policy Implications.

## TABLE OF CONTENTS & ACRONYM DIRECTORY
Full hierarchical index of chapters, tables, figures, abbreviations, and archival notes.
`,
      },
      {
        section_key: 'ch1_problem_context',
        title: 'Chapter 1: Problem Statement, Research Aims & Contextual Framing',
        starter_md: `## 1.1 Contextual Prologue and Intellectual Motivation
Trace the macro-theoretical motivation and contextual developments underpinning the research investigation.

## 1.2 Epistemic Statement of the Problem
Formulate the core theoretical paradox, empirical deficit, or institutional breakdown with scientific precision.

## 1.3 Overarching Research Aims and Specific Objectives
- Primary research aim.
- Specific exploratory, descriptive, and explanatory sub-objectives.

## 1.4 Research Questions and Conceptual Hypotheses
Formulate non-trivial, epistemically grounded questions and falsifiable hypotheses.

## 1.5 Scholarly Significance and Practical Relevance
- Contributions to paradigm development.
- Value to international policy agendas and local institutional actors.

## 1.6 Delimitations, Boundary Conditions and Methodological Scope
Define operational boundaries, exclusions, and contextual scope.
`,
      },
      {
        section_key: 'ch2_critical_literature',
        title: 'Chapter 2: Systematic Literature Review & Epistemological Stance',
        starter_md: `## 2.1 Review Protocol and Search Strategy
Document PRISMA / systematic search protocols across Web of Science, Scopus, Google Scholar, and institutional repositories.

## 2.2 Theoretical Paradigms and Foundational Schools of Thought
Deconstruct leading theoretical frameworks, ontological assumptions, and historical paradigm disputes.

## 2.3 Systematic Thematic Synthesis
Critically analyze empirical literature organized thematically across global, regional, and emerging economy contexts.

## 2.4 Critical Evaluation of Competing Perspectives & Unresolved Gaps
Synthesize tensions in previous findings and pinpoint the exact empirical and theoretical void filled by this thesis.

## 2.5 Conceptual Framework and Propositional Mapping
Develop a diagrammatic conceptual model with hypothesized direct, indirect, and moderating causal pathways.
`,
      },
      {
        section_key: 'ch3_methodology_rigor',
        title: 'Chapter 3: Advanced Methodology, Research Design & Rigor',
        starter_md: `## 3.1 Epistemological and Ontological Foundations
Justify the philosophical paradigm (Pragmatist / Critical Realist / Constructivist) governing inquiry.

## 3.2 Advanced Research Design & Mixed-Methods Architecture
Detail the research design (e.g. Explanatory Sequential or Multiphase Design) with clear phase integration protocols.

## 3.3 Sampling Strategy, Power Calculations & Inclusion Criteria
Document statistical power analysis (G*Power) or saturation protocols across multi-site sample groups.

## 3.4 Instrument Development, Pre-Testing & Psychometric Validation
Detail scale adaptation, exploratory/confirmatory factor analysis (EFA/CFA), and pilot testing metrics.

## 3.5 Data Integrity, Audit Trails and Ethical Governance
Explain audit trails, ethical clearance certifications, data encryption, and transparent consent mechanisms.
`,
      },
      {
        section_key: 'ch4_empirical_analysis',
        title: 'Chapter 4: Empirical Findings, Statistical Modeling & Thematic Synthesis',
        starter_md: `## 4.1 Sample Adequacy, Diagnostics & Data Screening
Missing value analysis, normality checks, multicollinearity diagnostics (VIF), and demographic characteristics.

## 4.2 Primary Empirical Analysis & Hypothesis Testing
Present inferential models (Structural Equation Modeling / Hierarchical Multiple Regression / ANOVA) with full statistical metrics.

## 4.3 Qualitative Thematic Coding & Thick Descriptive Narratives
Present qualitative thematic codebooks, verbatim informant testimony, and inductive insights.

## 4.4 Data Triangulation & Cross-Method Joint Display
Present mixed-methods joint displays illustrating where quantitative indicators and qualitative testimony converge or diverge.
`,
      },
      {
        section_key: 'ch5_scholarly_discussion',
        title: 'Chapter 5: Scholarly Discussion & Theoretical Contributions',
        starter_md: `## 5.1 Deep Triangulation with Landmark Literature
Situate empirical findings within landmark literature, identifying confirmations and contradictions.

## 5.2 Theoretical Novelty and Conceptual Model Refinements
Demonstrate how the original conceptual framework is modified or enriched based on empirical evidence.

## 5.3 Empirical Anomalies, Counter-Intuitive Insights & Unexpected Observations
Interrogate unpredicted findings through contextual and socio-cultural lenses.
`,
      },
      {
        section_key: 'ch6_implications_conclusion',
        title: 'Chapter 6: Practical Implications, Recommendations & Future Agenda',
        starter_md: `## 6.1 Policy Recommendations for Macro and Meso Governance
Actionable, evidence-backed recommendations for government ministries, regulatory authorities, and international bodies.

## 6.2 Industry and Operational Recommendations
Organizational reforms, operational workflows, and strategic change management guidelines.

## 6.3 Delimitations and Reflexive Methodological Limitations
Reflexive critique of study boundaries, sample constraints, and researcher positionality.

## 6.4 Directions for Emerging Research Agenda
Specific, innovative avenues for future doctoral and postdoctoral investigations.

## 6.5 Concluding Scholarly Statement
Final scholarly synthesis encapsulating the core contribution of the thesis to the discipline.
`,
      },
      {
        section_key: 'references_thesis',
        title: 'Comprehensive Academic References & Bibliography',
        starter_md: `## Comprehensive Academic References & Bibliography
Exhaustive, peer-reviewed bibliography formatted according to institutional citation conventions (APA 7th, Harvard, or Chicago Manual of Style).
`,
      },
      {
        section_key: 'appendices_thesis',
        title: 'Methodological Appendices & Supplementary Material',
        starter_md: `## Methodological Appendices
- Appendix A: Informed Consent and Participant Information Documents
- Appendix B: Quantitative Survey Instrument
- Appendix C: Qualitative Key Informant Interview Schedule
- Appendix D: Institutional Ethics Review Board Clearance Certificate
- Appendix E: Statistical Diagnostics, Correlation Matrices, and Codebook
`,
      },
    ],
  },
  {
    id: 'builtin-article',
    slug: 'imrad-journal-article',
    title: 'IMRaD Peer-Reviewed Journal Article & Scientific Manuscript',
    category: 'article',
    summary:
      'Professional academic manuscript adhering to standard peer-reviewed journal publishing standards (Introduction, Methods, Results, and Discussion) with structured abstract, reproducible protocols, and APA/Harvard references.',
    default_methodology: 'quantitative',
    locale: 'en',
    sections: [
      {
        section_key: 'title_abstract',
        title: 'Title, Authors, Structured Abstract & Keywords',
        starter_md: `# MANUSCRIPT TITLE: CONCISE, DESCRIPTIVE, AND INFORMATIVE

**Author Names:** [Author 1]^1*, [Author 2]^2  
**Affiliations:**  
^1 Department of [Name], [Institution Name], [City, Country]  
^2 Department of [Name], [Institution Name], [City, Country]  
*Corresponding Author Email: [author@institution.edu]*

---

## STRUCTURED ABSTRACT
- **Background:** (Contextualize the scientific or policy dilemma in 2–3 sentences)
- **Objective:** (Define the exact aim and hypothesis tested)
- **Methods:** (Specify study design, setting, sample size, primary instruments, and statistical tests)
- **Results:** (Key quantitative metrics, effect sizes, p-values, or emergent themes)
- **Conclusion:** (Principal conclusion and primary scholarly contribution)

**Keywords:** *Keyword 1, Keyword 2, Keyword 3, Keyword 4, Keyword 5*  
**JEL / MeSH Codes:** [Classification Codes]
`,
      },
      {
        section_key: 'introduction_imrad',
        title: '1. Introduction & Background',
        starter_md: `## 1.1 Context and Significance
Establish the academic and societal context of the study.

## 1.2 State of the Art and Prior Scholarship
Synthesize critical literature, highlighting landmark studies and contested claims.

## 1.3 Unresolved Scientific Gap
Clearly define what is missing or contradictory in existing evidence.

## 1.4 Research Objectives and Hypothesis
State the precise question answered by this paper and the hypothesized relationships.
`,
      },
      {
        section_key: 'methods_imrad',
        title: '2. Materials and Methods',
        starter_md: `## 2.1 Study Design and Setting
Specify whether the investigation is observational, experimental, cross-sectional, or mixed-methods.

## 2.2 Study Participants and Sampling Criteria
Define eligibility, inclusion/exclusion criteria, sample size justification, and sampling procedures.

## 2.3 Variables and Measurement Protocols
Operationalize independent, dependent, and covariate variables. Detail measurement scales and instrument validity.

## 2.4 Data Collection Procedures
Chronological description of data gathering protocols, pilot testing, and quality control.

## 2.5 Statistical Analysis and Software Specifications
State software used (e.g. R version 4.3 / Stata 18 / Python statsmodels), statistical tests performed, alpha levels, and robustness checks.

## 2.6 Ethical Approval and Informed Consent
Cite IRB / ethics committee approval reference and consent procedures.
`,
      },
      {
        section_key: 'results_imrad',
        title: '3. Results & Empirical Findings',
        starter_md: `## 3.1 Participant Characteristics and Baseline Metrics
Report response rate, demographic characteristics, and descriptive statistics.

## 3.2 Primary Outcome Measures and Hypothesis Tests
Present inferential findings (regression coefficients, odds ratios, ANOVA results) with exact confidence intervals and p-values.

## 3.3 Secondary and Subgroup Analyses
Highlight secondary interactions, moderation effects, and sensitivity analyses.

## 3.4 Figures and Tables
Reference high-resolution tables and publication-ready figures displaying main trends.
`,
      },
      {
        section_key: 'discussion_imrad',
        title: '4. Discussion & Scholarly Synthesis',
        starter_md: `## 4.1 Principal Findings
Summarize key empirical insights without repeating raw statistics.

## 4.2 Comparison with Prior Landmark Literature
Examine agreements and contradictions with previous studies across diverse contexts.

## 4.3 Plausible Mechanisms and Theoretical Explanations
Explain why the observed results occurred, linking back to theory.

## 4.4 Strengths and Scientific Limitations
Critique study methodology, generalizability, sample constraints, and measurement limitations.
`,
      },
      {
        section_key: 'conclusion_declarations',
        title: '5. Conclusion, Acknowledgements & Declarations',
        starter_md: `## 5.1 Scholarly Conclusions
State what can be deduced conclusively from the empirical evidence.

## 5.2 Practical and Policy Implications
Outline tangible takeaways for policy makers, managers, and researchers.

## 5.3 Author Contributions (CRediT Taxonomy)
Document conceptualization, formal analysis, investigation, writing, and supervision roles.

## 5.4 Funding Statement & Conflict of Interest
Disclose research grants and declare no competing financial or non-financial conflicts.

## 5.5 Data Availability Statement
State where research datasets, codebooks, and replication scripts are accessible.
`,
      },
      {
        section_key: 'references_imrad',
        title: 'References (Journal Standard)',
        starter_md: `## References
Formatted strictly in accordance with target journal guidelines (APA 7th, IEEE, Harvard, or Nature/Vancouver format).
`,
      },
    ],
  },
  {
    id: 'builtin-capstone',
    slug: 'undergraduate-capstone-project',
    title: 'Undergraduate Capstone & Applied Industry Project',
    category: 'capstone',
    summary:
      'Action-oriented applied project blueprint covering institutional diagnosis, environmental scanning, prototype architecture, pilot deployment, risk mitigation, and financial cost-benefit assessment.',
    default_methodology: 'mixed_methods',
    locale: 'en',
    sections: [
      {
        section_key: 'executive_summary',
        title: 'Executive Summary & Project Charter',
        starter_md: `# APPLIED CAPSTONE PROJECT CHARTER

## EXECUTIVE SUMMARY
Concise overview of business problem, industry diagnosis, technical solution, pilot validation, and strategic return on investment.

## PROJECT STAKEHOLDER DIRECTORY
Directory of project sponsors, academic advisors, industry mentors, and technical contributors.
`,
      },
      {
        section_key: 'ch1_business_case',
        title: 'Chapter 1: Organizational Context & Business Case',
        starter_md: `## 1.1 Organizational Profile and Industry Context
Describe the sponsoring organization, business domain, and operational environment.

## 1.2 Problem Definition and Pain Points
Document operational bottlenecks, manual inefficiencies, or commercial vulnerabilities.

## 1.3 Project Purpose and Core Deliverables
Formulate exact tangible solutions, system modules, or process workflows delivered.

## 1.4 Business Justification and Stakeholder Value
Quantify financial, operational, customer satisfaction, or compliance benefits.

## 1.5 Project Scope and Boundary Constraints
Document inclusions, explicit exclusions, and project constraints.
`,
      },
      {
        section_key: 'ch2_benchmarking',
        title: 'Chapter 2: Industry Benchmarking & Best Practices Review',
        starter_md: `## 2.1 Environmental Scanning and Market Trends
Review technological advancements, commercial innovations, and regulatory standards.

## 2.2 Competitive Analysis and Solution Benchmarking
Benchmark competing tools, industrial workflows, and case study precedents.

## 2.3 Theoretical and Engineering Frameworks
Apply systems engineering, design thinking, or business process reengineering paradigms.
`,
      },
      {
        section_key: 'ch3_applied_methodology',
        title: 'Chapter 3: Applied Methodology & Solution Architecture',
        starter_md: `## 3.1 Diagnostic Methodology and Requirements Elicitation
User stories, functional requirements, non-functional security constraints, and data flows.

## 3.2 System Architecture and Solution Design
High-level architectural diagrams, component interactions, database schemas, and UX wireframes.

## 3.3 Development Lifecycle & Iterative Methodology
Agile / Scrum sprint breakdown, development tools, technology stack, and version control.

## 3.4 Quality Assurance and Verification Protocols
Testing plan covering unit testing, integration verification, user acceptance testing (UAT), and load testing.
`,
      },
      {
        section_key: 'ch4_implementation',
        title: 'Chapter 4: Implementation Results, Pilot Testing & Performance Metrics',
        starter_md: `## 4.1 Deployment and Rollout Milestones
Staged deployment timeline, infrastructure configuration, and pilot group onboarding.

## 4.2 Pilot Test Results & Key Performance Indicators (KPIs)
Empirical metrics measuring error reduction, throughput acceleration, adoption rates, and cost savings.

## 4.3 Stakeholder Feedback and User Acceptance Analysis
Quantitative survey ratings and qualitative feedback from pilot end-users.
`,
      },
      {
        section_key: 'ch5_strategic_evaluation',
        title: 'Chapter 5: Cost-Benefit Analysis, Risk Management & Strategic Roadmap',
        starter_md: `## 5.1 Financial Cost-Benefit and ROI Analysis
Development expenditures vs projected cost reductions and net commercial value.

## 5.2 Risk Assessment and Mitigation Matrix
Operational, security, financial, and regulatory risks with tangible mitigation workflows.

## 5.3 Change Management and Full Scale Rollout Roadmap
Training plans, documentation handovers, and nationwide or enterprise-wide rollout schedule.

## 5.4 Long-Term Maintenance and Sustainability Plan
Post-implementation support protocols, bug-fixing cycles, and future feature enhancements.
`,
      },
      {
        section_key: 'references_capstone',
        title: 'References & Technical Documentation',
        starter_md: `## References & Technical Documentation
Industry whitepapers, engineering manuals, software standards, and academic literature.
`,
      },
      {
        section_key: 'appendices_capstone',
        title: 'Technical Appendices, Codebooks & User Manuals',
        starter_md: `## Technical Appendices
- Appendix A: Full System Requirements Specification (SRS)
- Appendix B: Database Entity Relationship Diagram (ERD) & Schema
- Appendix C: User Acceptance Testing (UAT) Sign-off Sheets
- Appendix D: System Administrator Deployment & Maintenance Guide
`,
      },
    ],
  },
  {
    id: 'builtin-proposal',
    slug: 'academic-research-proposal',
    title: 'Academic Research Proposal & Grant Blueprint',
    category: 'proposal',
    summary:
      'Rigorous research proposal and grant submission blueprint including problem statement, preliminary literature synthesis, comprehensive methodology, work breakdown timeline (Gantt), itemized budget, and ethical governance.',
    default_methodology: 'mixed_methods',
    locale: 'en',
    sections: [
      {
        section_key: 'proposal_summary',
        title: 'Executive Project Summary & Project Factsheet',
        starter_md: `# RESEARCH PROPOSAL & GRANT APPLICATION

## PROJECT FACTSHEET
- **Project Title:** [Full Working Title of the Proposed Investigation]
- **Principal Investigator (PI):** [Name, Qualifications, Department, Institution]
- **Co-Investigators & Collaborators:** [Collaborating Faculty / Institutions]
- **Proposed Project Duration:** [e.g. 12 Months / 24 Months]
- **Total Funding Requested:** [e.g. 75,000 ZMW / $5,000 USD]
- **Target Field Site:** [Geographic and Institutional Setting]

---

## EXECUTIVE PROJECT SUMMARY (250 WORDS)
Structured synthesis articulating the urgent academic or social challenge, proposed research questions, empirical methodology, expected deliverables, and strategic policy value.
`,
      },
      {
        section_key: 'section1_background',
        title: 'Section 1: Project Background, Problem Statement & Objectives',
        starter_md: `## 1.1 Context and Intellectual Motivation
Trace the emergence of the problem within international and domestic development contexts.

## 1.2 Rigorous Problem Statement
Articulate the specific knowledge deficit, policy inconsistency, or practical problem being investigated.

## 1.3 Research Objectives and Questions
- Primary general objective.
- Specific, measurable sub-objectives and corresponding research questions.

## 1.4 Scholarly and Practical Significance
Detail why this research deserves funding and institutional authorization.
`,
      },
      {
        section_key: 'section2_literature',
        title: 'Section 2: Preliminary Literature Review & Theoretical Framing',
        starter_md: `## 2.1 Theoretical Foundations
Outline the primary academic theories guiding the proposed investigation.

## 2.2 Review of Key Empirical Precedents
Synthesize prior baseline investigations and pinpoint unresolved empirical debates.

## 2.3 Proposed Value Addition and Research Gap
Articulate clearly how the proposed study advances knowledge beyond prior literature.
`,
      },
      {
        section_key: 'section3_methodology',
        title: 'Section 3: Detailed Research Methodology & Implementation Strategy',
        starter_md: `## 3.1 Research Philosophy and Empirical Design
Justify chosen quantitative, qualitative, or mixed-methods convergent design.

## 3.2 Target Population, Sampling Frame & Sample Size Justification
Provide mathematical sample size calculation and multi-stage sampling protocols.

## 3.3 Data Collection Instruments and Quality Controls
Describe survey instruments, interview schedules, pilot testing protocols, and validation procedures.

## 3.4 Data Analysis Plan & Software Tools
Detail planned descriptive, inferential, and qualitative thematic analysis protocols.

## 3.5 Ethical Governance, Informed Consent & Institutional Clearances
Affirm ethical procedures, IRB approval timelines, data security, and participant protections.
`,
      },
      {
        section_key: 'section4_workplan_budget',
        title: 'Section 4: Work Breakdown Structure, Gantt Timeline & Itemized Budget',
        starter_md: `## 4.1 Work Breakdown Structure (WBS)
- **Phase 1: Inception & Ethical Clearances (Months 1–2):** Literature review, instrument design, IRB submission.
- **Phase 2: Pilot Testing & Fieldwork Data Collection (Months 3–6):** Questionnaire deployment, interviews.
- **Phase 3: Data Cleaning, Transcription & Analysis (Months 7–9):** Statistical modeling, thematic synthesis.
- **Phase 4: Synthesis, Drafting & Peer Review (Months 10–11):** Drafting chapters, supervisor review.
- **Phase 5: Defense, Dissemination & Publication (Month 12):** Oral defense, policy briefs, journal submission.

## 4.2 Itemized Project Budget & Financial Justification

| Budget Category | Description / Quantity | Unit Cost (ZMW) | Total Cost (ZMW) |
| --- | --- | --- | --- |
| Personnel & Fieldwork | Research Assistants (2 RAs x 15 field days) | 300 / day | 9,000 |
| Participant Transport | Travel reimbursements for key informant interviews | 150 / session | 3,600 |
| Printing & Materials | Questionnaires, consent forms, binding | Lump sum | 2,400 |
| Software & Licences | Statistical software and audio transcription tools | Annual subscription | 4,500 |
| Dissemination & Workshops | Stakeholder validation workshop & publication fees | Event budget | 10,500 |
| Contingency (10%) | Unforeseen fieldwork expenditures | 10% | 3,000 |
| **Total Requested Budget** | | | **33,000 ZMW** |

## 4.3 Risk Management & Contingency Plan
Document operational and data risks alongside concrete mitigation plans.
`,
      },
      {
        section_key: 'references_proposal',
        title: 'References & Consulted Literature',
        starter_md: `## References & Consulted Literature
Formal academic bibliography supporting the research proposal.
`,
      },
      {
        section_key: 'appendices_proposal',
        title: 'Annexes: Draft Questionnaires, Consent Letters & Investigator CVs',
        starter_md: `## Annexes
- Annex A: Draft Survey Questionnaire
- Annex B: Semi-Structured Key Informant Interview Guide
- Annex C: Informed Consent and Participant Information Form
- Annex D: Principal Investigator Academic Curriculum Vitae (CV)
`,
      },
    ],
  },
];

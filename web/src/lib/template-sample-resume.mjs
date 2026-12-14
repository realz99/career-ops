/**
 * The resume every template preview is filled with: invented end to end, so a
 * gallery card, a demo and an empty install all show a complete layout across
 * every section without anyone's real data in it. Names, employers and contact
 * details are fictional; the email uses the reserved example.com domain.
 *
 * Shaped for build-cv-html.mjs (lib/cv-payload-schema.mjs, format "html").
 */
export const SAMPLE_CV_PAYLOAD = {
  lang: "en",
  page_format: "letter",
  candidate: {
    name: "Jordan Rivera",
    phone: "+1 555 010 0142",
    email: "jordan.rivera@example.com",
    location: "Springfield, USA",
  },
  summary:
    "Operations leader who builds small teams and the systems they run on. Eight years turning unclear processes into dependable ones, with a record of shipping on schedule.",
  competencies: ["Process design", "Team leadership", "Budgeting", "Vendor management", "Reporting"],
  experience: [
    {
      company: "Harbor & Pine Labs",
      role: "Director of Operations",
      location: "Remote",
      context: "Mid-size product company, 120 people.",
      dates: "2021 - Present",
      bullets: [
        "Rebuilt the quarterly planning cycle, cutting planning time from six weeks to three.",
        "Led a team of 14 across support, logistics and finance operations.",
        "Consolidated four vendor contracts into two, saving 18% of the annual spend.",
      ],
    },
    {
      company: "Cedar Row Trading",
      role: "Operations Manager",
      location: "Springfield, USA",
      dates: "2016 - 2021",
      bullets: [
        "Introduced weekly metrics reviews that the leadership team kept using after the first year.",
        "Opened a second fulfilment site on budget and two weeks early.",
      ],
    },
  ],
  projects: [
    {
      name: "Onboarding playbook",
      badge: "Internal",
      tech: "Docs, checklists",
      description: "A one-page-per-role guide that cut new-hire ramp time from 90 days to 60.",
    },
  ],
  education: [
    {
      title: "BA in Business Administration",
      org: "Springfield State University",
      location: "Springfield, USA",
      year: "2016",
      description: "Graduated with honors.",
    },
  ],
  certifications: [{ title: "Project Management Professional", org: "Sample Institute", year: "2019" }],
  awards: [{ title: "Operations Excellence Award", org: "Harbor & Pine Labs", year: "2023" }],
  skills: [
    { category: "Tools", items: "Spreadsheets, SQL, workflow automation" },
    { category: "Languages", items: ["English", "Spanish"] },
  ],
  interests: ["Trail running", "Board games", "Woodworking"],
};

/**
 * A second fictional CV for the Service Desk gallery card. The same invented
 * candidate, written in the service-desk register and section order, so the
 * preview shows what the template is for rather than an operations résumé.
 * Deliberately carries no competencies: this template has no competency block.
 */
export const SAMPLE_SERVICE_DESK_PAYLOAD = {
  lang: "en",
  page_format: "a4",
  candidate: {
    name: "Jordan Rivera",
    title: "Senior Service Desk Analyst",
    phone: "+44 20 7946 0142",
    email: "jordan.rivera@example.com",
    location: "London, UK",
  },
  summary:
    "I provide second-line support for digital services used by recruitment, NHS and government teams. I own complex cases, keep the person who raised the issue informed, and use service reporting to find the faults behind repeat contacts.\n\nMy reporting combines ticket age, repeat contacts and customer feedback to brief service managers on SLA risk and agree the next fix.",
  skills: [
    { category: "Recruitment platform support", items: "Employer dashboards, role-based access, hiring manager guidance" },
    { category: "Customer service management", items: "Complex complaints, de-escalation, case ownership and updates" },
    { category: "Incident and problem management", items: "Second-line triage, impact and urgency, defect reproduction" },
    { category: "IT service reporting", items: "Excel, Power BI, ageing tickets, SLA risk and repeat contacts" },
    { category: "Service platforms and tools", items: "ServiceNow, Salesforce, Jira, Microsoft 365" },
    { category: "Continual service improvement", items: "Knowledge articles, user feedback, analyst coaching" },
  ],
  experience: [
    {
      company: "Harbor & Pine Services",
      role: "Senior Service Desk Analyst",
      location: "London, UK",
      dates: "2021 - Present",
      bullets: [
        "Support hiring teams on the employer dashboard. Check permissions, trace the blocked step and explain the next action.",
        "Manage the second-line queue across NHS and government accounts, prioritising by impact and reviewing ageing cases against the SLA.",
        "Take ownership of complex complaints, agree a time for the next update and follow the case through to resolution.",
        "Produce Excel and Power BI reports on service reliability, repeat contacts and customer satisfaction.",
      ],
    },
    {
      company: "Cedar Row Support",
      role: "IT Support Analyst",
      location: "Manchester, UK",
      dates: "2016 - 2021",
      bullets: [
        "Provided phone, email and chat support for Microsoft 365, mailbox and endpoint issues.",
        "Resolved locked accounts, MFA failures and permission errors, escalating suspicious sign-ins to security.",
        "Wrote quick-reference guides and handed over open incidents with the next owner and update time.",
      ],
    },
    {
      company: "Springfield Health",
      role: "Customer Support & Systems Analyst",
      location: "London, UK",
      dates: "2011 - 2016",
      bullets: [
        "Logged live queries and complaints in a regulated healthcare environment, checking the customer record before explaining the next step.",
        "Tracked portal defects with technical colleagues and gave service teams the agreed workaround.",
      ],
    },
  ],
  projects: [
    { name: "Disputed report review", description: "Separated a question about using a report from a product defect, agreed owners and kept the customer informed." },
    { name: "Client action tracker", description: "Brought actions from calls and emails into one tracker, with an owner and next update for each item." },
    { name: "Task-based FAQs", description: "Turned frequent post-launch questions into task-based guidance for the support team." },
  ],
  education: [
    { title: "BSc, Business Information Systems", org: "Springfield University, London" },
    { title: "MBA, Strategic Management", org: "University of Wales, Cardiff" },
  ],
  certifications: [
    { title: "ITIL Foundation", year: "2016" },
    { title: "PRINCE2 Practitioner" },
    { title: "Microsoft Azure Security Engineer Associate" },
  ],
};

/**
 * The cover letter every cover template preview is filled with. Same person as
 * SAMPLE_CV_PAYLOAD, an invented employer, and the shape generate-cover-letter.mjs
 * takes (candidate + letter).
 */
export const SAMPLE_COVER_PAYLOAD = {
  candidate: { ...SAMPLE_CV_PAYLOAD.candidate },
  letter: {
    company: "Northwind Example Co.",
    location: "Springfield, USA",
    role_title: "Head of Operations",
    greeting: "Dear Hiring Team,",
    opening:
      "I am writing about the Head of Operations role. Running operations for a growing company is the work I have done for the last eight years.",
    profile_intro:
      "At Harbor & Pine Labs I rebuilt the planning cycle and led a team of 14. Before that I opened a second fulfilment site on budget and two weeks early.",
    achievements: [
      { lead: "Planning", impact: "cut the quarterly cycle from six weeks to three." },
      { lead: "Vendors", impact: "consolidated four contracts into two, saving 18% of annual spend." },
    ],
    closing: "I would welcome a conversation about how I can help your team.",
    signature: { valediction: "Sincerely," },
  },
};

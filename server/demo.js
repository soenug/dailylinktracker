import { dayStamp, linkInput, shiftDay, startOfWeek } from './domain.js';

const examples = [
  ['Booz Allen Hamilton', 'Program Analyst', 'https://careers.boozallen.com/?q=program+analyst', ['Hybrid', 'Public Trust']],
  ['Accenture Federal', 'Cybersecurity Consultant', 'https://www.accenture.com/us-en/careers/jobsearch?jk=cybersecurity', ['Hybrid', 'Security Clearance']],
  ['Microsoft', 'Customer Success Manager', 'https://jobs.careers.microsoft.com/global/en/search?q=customer+success', ['Remote']],
  ['Deloitte', 'Technology Strategy Consultant', 'https://apply.deloitte.com/en_US/careers/SearchJobs/technology', ['Hybrid']],
  ['Leidos', 'Cloud Security Engineer', 'https://careers.leidos.com/search/jobs?q=cloud+security', ['In Person', 'Security Clearance']],
  ['Guidehouse', 'Business Analyst', 'https://careers.guidehouse.com/search/?q=business+analyst', ['Hybrid', 'Public Trust']],
  ['Salesforce', 'Research on distributed work', 'https://www.salesforce.com/blog/remote-work/', ['Remote'], 'Research'],
  ['ServiceNow', 'Platform Support Engineer', 'https://careers.servicenow.com/jobs/?search=platform+support', ['Hybrid']],
  ['Peraton', 'IT Service Desk Analyst', 'https://careers.peraton.com/jobs/?search=service+desk', ['On Site', 'Public Trust']],
  ['IBM', 'Data Engineer', 'https://www.ibm.com/careers/search?field_keyword_05=data+engineer', ['In Person']],
  ['ICF', 'Digital Services Analyst', 'https://www.icf.com/careers/jobs?search=digital+services', ['Hybrid', 'Public Trust']],
  ['Google', 'Technical Program Manager', 'https://www.google.com/about/careers/applications/jobs/results/?q=technical+program+manager', [], 'Job Posting'],
];

export const demoAccounts = [
  ['demo', 'Jordan Lee', 'admin'], ['scrapper', 'Maya Patel', 'scrapper'], ['bidder', 'Alex Morgan', 'bidder'],
];

export async function seedDemo(store) {
  await store.seedDemoUsers(demoAccounts, 'tracker-demo');
  if (await store.hasLinks()) return;
  const today = store.dayFor(Date.now());
  const monday = startOfWeek(today);
  const elapsed = Math.round((dayStamp(today) - dayStamp(monday)) / 86_400_000);
  const volume = [3, 5, 4, 6, 3, 1, 2];
  let link = 0;
  for (let offset = -7; offset <= elapsed; offset++) {
    const date = shiftDay(monday, offset);
    const count = offset < 0 ? [2, 1, 2, 1, 3, 0, 0][offset + 7] : volume[offset];
    for (let slot = 0; slot < count; slot++) {
      const [company, title, rawUrl, tags, category = 'Job Posting'] = examples[link++ % examples.length];
      const url = new URL(rawUrl);
      url.searchParams.set('sample', String(link));
      const at = date === today ? Date.now() - (count - slot) * 1000 : dayStamp(date) + (18 + slot * 0.1) * 3_600_000;
      await store.insertLink(linkInput({ company, url: url.href, category }),
        { title, tags, status: 'scanned', message: '' }, slot % 2 ? 'Maya Patel' : 'Jordan Lee', at);
    }
  }
}

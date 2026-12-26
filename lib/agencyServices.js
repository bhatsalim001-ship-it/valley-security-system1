'use strict';

// The public catalogue is editorial content. Never populate it from private
// deployment projects, client lists or employee records.
module.exports = [
  {
    path: '/services/security-guards',
    label: 'Security guard services',
    category: 'Security',
    heading: 'Security guards in Srinagar and Jammu & Kashmir',
    title: 'Security Guards in Srinagar, Kashmir | Valley Security Service Agency',
    description: 'Arrange guards and supervisors for hospitals, offices and commercial sites in Srinagar. Plan gate coverage and shift handovers with Valley Security Service Agency.',
    summary: 'Uniformed guards and supervisors for entrances, visitor desks and commercial or institutional premises.',
    lead: 'A hospital entrance and a locked office need different kinds of cover. Our Srinagar team can discuss where guards should be posted, what they should check and who they should contact when something changes.',
    section: 'Work out how many posts you need',
    paragraphs: [
      'Start with a walk around the site during its busiest hour. Mark each gate, reception desk and delivery entrance that needs someone present at the same time. Then repeat the exercise for the evening shift.',
      'For example, if the main gate needs a guard throughout the day and the delivery gate opens for four hours, describe these as two separate posts. Include time for breaks, handovers and any patrol that would take a guard away from a gate.'
    ],
    checklistTitle: 'What to include in a request for guard coverage',
    checklist: [
      'The locality, type of premises and times when each entrance is open.',
      'Which visitors, vehicles or deliveries need to be recorded, and who approves exceptions.',
      'Night and weekend requirements, supervisor visits and the person who receives incident reports.'
    ],
    questions: [
      ['Can I discuss a hospital or office assignment?', 'Yes. For a hospital, distinguish public entrances from areas with restricted access. For an office, list staff arrival times, visitor hours and the last person authorised to lock up.'],
      ['How can I check a guard’s agency ID?', 'Scan the QR code on the physical card. Compare the photo with the person and check the current status. If the details do not match, call the office before granting access.']
    ],
    action: 'Discuss guard coverage'
  },
  {
    path: '/services/manpower-outsourcing',
    label: 'Manpower outsourcing',
    category: 'Staffing',
    heading: 'Manpower outsourcing in Srinagar',
    title: 'Manpower Outsourcing in Srinagar | Valley Security Service Agency',
    description: 'Plan skilled, semi-skilled and support staffing for offices, healthcare sites and institutional tenders in Jammu and Kashmir with our Srinagar office.',
    summary: 'Skilled, semi-skilled and support personnel for healthcare campuses, offices and institutional contracts.',
    lead: 'For a staffing request, describe the work before deciding on a headcount. Valley Security Service Agency supplies personnel for institutions and commercial sites in Jammu and Kashmir.',
    section: 'Write a clear staffing schedule',
    paragraphs: [
      'List each role on a separate line with its duties, shift, location and required skills. A full-day reception desk and two morning support positions have different coverage needs even when the same department manages both.',
      'If several buildings share a team, identify the reporting point for each shift. Include time needed to move between locations. This makes it easier to compare proposals against the same workload.'
    ],
    checklistTitle: 'Preparing a tender enquiry',
    checklist: [
      'Share the public tender reference, issuing department, submission deadline and contract period.',
      'Separate mandatory qualifications from duties that can be explained during site induction.',
      'List holidays, weekly rest days, relief coverage and attendance reporting requirements.'
    ],
    questions: [
      ['Can the agency review an institutional staffing requirement?', 'Contact the Srinagar office with the public scope of work and deadline. Ask the team to confirm eligibility and availability for that specific contract.'],
      ['Do I need to send staff documents for an estimate?', 'No personal identity records are needed for an initial enquiry. Start with the role, location, shift and number of positions. Candidates should use the registration route provided by the agency.']
    ],
    action: 'Discuss staffing requirements'
  },
  {
    path: '/services/facility-management',
    label: 'Facility management',
    category: 'Operations',
    heading: 'Facility management in Srinagar',
    title: 'Facility Management in Srinagar | Valley Security Service Agency',
    description: 'Discuss housekeeping coordination, on-site supervision and support staffing for offices and institutions with Valley Security Service Agency in Srinagar.',
    summary: 'Housekeeping coordination, daily supervision and operational staffing for shared buildings and campuses.',
    lead: 'Our Srinagar office coordinates facility support for occupied buildings. A useful plan sets out which areas need attention, when work can happen and how the site supervisor checks the result.',
    section: 'Build a housekeeping schedule around the building',
    paragraphs: [
      'Separate high-traffic spaces from areas that can only be entered at set times. For an office, reception may need a check before opening and again after visitors leave. A meeting room may need attention between bookings.',
      'For a campus in Kashmir, discuss wet entrances and corridors during rain or snow. Agree who checks those areas, where to report a slip hazard and when an issue needs to go to the building manager.'
    ],
    checklistTitle: 'Agree on the daily handover',
    checklist: [
      'List buildings, floors and shared areas, including any restricted spaces.',
      'Set the frequency of each task and clarify who provides supplies and equipment.',
      'Name the supervisor who records completed work, missed tasks and follow-up requests.'
    ],
    questions: [
      ['What is the difference between staffing and facility management?', 'A staffing brief specifies roles and shifts. A facility management brief also defines the tasks, inspections and reporting needed to look after each area.'],
      ['How should I request support for more than one building?', 'Send a short schedule for each building with its locality, operating hours and busiest periods. The office can then discuss whether supervision can be shared.']
    ],
    action: 'Discuss facility support'
  }
];

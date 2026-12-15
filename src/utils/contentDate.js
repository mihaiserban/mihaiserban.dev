const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// Content dates are written as local midnight with a UTC offset, e.g.
// "2024-09-01T00:00+02:00". Gatsby's `formatString` formats in UTC, which
// turned that into "31 August 2024". Read the calendar date as it is written.
export const formatContentDate = (value) => {
  if (!value) return value;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return value;
  const [, year, month, day] = match;
  return `${day} ${MONTHS[Number(month) - 1]} ${year}`;
};

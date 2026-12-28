//! When modules open by themselves (ADR-0060). Pure date arithmetic: the caller passes in when the
//! learner joined and compares the results with its own clock.

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Iso8601;
use time::{Date, Duration, Month, OffsetDateTime, PrimitiveDateTime, Time, UtcOffset, Weekday};
use ts_rs::TS;

/// Courses with a schedule need this version: older apps don't know the field.
pub const SCHEDULE_SINCE: semver::Version = semver::Version::new(0, 8, 0);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ScheduleUnit {
    Hour,
    Day,
    Week,
    Month,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum DayOfWeek {
    Monday,
    Tuesday,
    Wednesday,
    Thursday,
    Friday,
    Saturday,
    Sunday,
}

impl From<Weekday> for DayOfWeek {
    fn from(day: Weekday) -> Self {
        match day {
            Weekday::Monday => Self::Monday,
            Weekday::Tuesday => Self::Tuesday,
            Weekday::Wednesday => Self::Wednesday,
            Weekday::Thursday => Self::Thursday,
            Weekday::Friday => Self::Friday,
            Weekday::Saturday => Self::Saturday,
            Weekday::Sunday => Self::Sunday,
        }
    }
}

fn one() -> u32 {
    1
}

fn yes() -> bool {
    true
}

/// `course.json` `schedule`. The JSON Schema limits every number and list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Schedule {
    /// Every N units: 2 with `day` opens modules every second working day.
    #[serde(default = "one")]
    pub every: u32,
    pub unit: ScheduleUnit,
    #[serde(default = "one")]
    pub modules_per_opening: u32,
    /// `YYYY-MM-DD` for the whole batch; absent: from the moment each learner joins.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<String>,
    /// `HH:MM`, on the clock of `utc_offset`.
    pub time: String,
    /// `+05:30`. Written down so every computer opens a module at the same moment.
    pub utc_offset: String,
    #[serde(default)]
    pub days_off: Vec<DayOfWeek>,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub holidays: Vec<String>,
    /// A module also needs the one before it complete. `false`: only the time counts.
    #[serde(default = "yes")]
    pub require_previous: bool,
}

fn date(text: &str) -> Option<Date> {
    Date::parse(text, &Iso8601::DATE).ok()
}

fn clock(text: &str) -> Option<Time> {
    let (h, m) = text.split_once(':')?;
    Time::from_hms(h.parse().ok()?, m.parse().ok()?, 0).ok()
}

fn offset(text: &str) -> Option<UtcOffset> {
    let sign = if text.starts_with('-') { -1 } else { 1 };
    let (h, m) = text.get(1..)?.split_once(':')?;
    let (h, m): (i8, i8) = (h.parse().ok()?, m.parse().ok()?);
    UtcOffset::from_hms(sign * h, sign * m, 0).ok()
}

/// The same day `n` months later, or that month's last day: 31 January, 28 February, 31 March.
fn add_months(from: Date, n: u32) -> Option<Date> {
    let index = i64::from(from.year()) * 12 + i64::from(u8::from(from.month())) - 1 + i64::from(n);
    let year = i32::try_from(index.div_euclid(12)).ok()?;
    let month = Month::try_from(u8::try_from(index.rem_euclid(12) + 1).ok()?).ok()?;
    Date::from_calendar_date(year, month, from.day().min(month.length(year))).ok()
}

impl Schedule {
    /// The first thing the schema cannot see that is wrong, in words for the teacher.
    pub fn problem(&self) -> Option<String> {
        if let Some(bad) = self
            .start_date
            .iter()
            .chain(&self.holidays)
            .find(|d| date(d).is_none())
        {
            return Some(format!("{bad} is not a date in the calendar"));
        }
        if !(1..=30).contains(&self.every)
            || !(1..=20).contains(&self.modules_per_opening)
            || self.holidays.len() > 100
        {
            return Some("a number in the schedule is too small or too large".to_owned());
        }
        if self.time.len() != 5
            || self.utc_offset.len() != 6
            || clock(&self.time).is_none()
            || offset(&self.utc_offset).is_none()
        {
            return Some("the opening time or its UTC offset is not valid".to_owned());
        }
        if (0..7).all(|i| {
            let day = DayOfWeek::from(Weekday::Monday.nth_next(i));
            self.days_off.contains(&day)
        }) {
            return Some("every day of the week is a day off, so no module could open".to_owned());
        }
        None
    }

    /// When each of the first `modules` modules opens, in course order. `None` when the schedule
    /// is not valid (see [`Schedule::problem`]).
    pub fn openings(&self, joined: OffsetDateTime, modules: usize) -> Option<Vec<OffsetDateTime>> {
        if self.problem().is_some() {
            return None;
        }
        let zone = offset(&self.utc_offset)?;
        let time = clock(&self.time)?;
        let holidays: Vec<Date> = self.holidays.iter().filter_map(|d| date(d)).collect();
        let is_off = |d: Date| self.days_off.contains(&d.weekday().into()) || holidays.contains(&d);
        let working = |mut d: Date| {
            while is_off(d) {
                d = d.next_day()?;
            }
            Some(d)
        };
        let at = |d: Date| PrimitiveDateTime::new(d, time).assume_offset(zone);

        let joined = joined.to_offset(zone);
        let start = match &self.start_date {
            Some(text) => date(text)?,
            None => joined.date(),
        };
        // Whoever joins on their own time starts at once, even on a day off.
        let first = match self.start_date {
            Some(_) => at(working(start)?),
            None => joined,
        };
        let per = self.modules_per_opening as usize;
        let mut times = Vec::with_capacity(modules.div_ceil(per));
        let mut last = first;
        for i in 0..modules.div_ceil(per) {
            if i > 0 {
                last = match self.unit {
                    ScheduleUnit::Hour => {
                        let step = Duration::hours(i64::from(self.every));
                        let mut next = last.checked_add(step)?;
                        while is_off(next.date()) {
                            next = next.checked_add(step)?;
                        }
                        next
                    }
                    // Counts working days, so "every day" goes from Saturday to Monday.
                    ScheduleUnit::Day => {
                        let mut day = last.date();
                        for _ in 0..self.every {
                            day = working(day.next_day()?)?;
                        }
                        at(day)
                    }
                    // Counted from the start date, so a holiday moves one opening and not the rest.
                    ScheduleUnit::Week => {
                        let days = Duration::weeks(i64::from(self.every) * i as i64);
                        at(working(start.checked_add(days)?)?)
                    }
                    ScheduleUnit::Month => {
                        let months = self.every.checked_mul(u32::try_from(i).ok()?)?;
                        at(working(add_months(start, months)?)?)
                    }
                };
            }
            times.push(last);
        }
        Some((0..modules).map(|i| times[i / per]).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::format_description::well_known::Rfc3339;

    fn schedule(unit: ScheduleUnit, start: Option<&str>) -> Schedule {
        Schedule {
            every: 1,
            unit,
            modules_per_opening: 1,
            start_date: start.map(str::to_owned),
            time: "09:00".into(),
            utc_offset: "+05:30".into(),
            days_off: vec![],
            holidays: vec![],
            require_previous: true,
        }
    }

    fn opens(s: &Schedule, joined: &str, n: usize) -> Vec<String> {
        s.openings(OffsetDateTime::parse(joined, &Rfc3339).unwrap(), n)
            .unwrap()
            .iter()
            .map(|t| t.format(&Rfc3339).unwrap()[..16].to_owned())
            .collect()
    }

    const JOINED: &str = "2027-01-01T06:00:00Z";

    #[test]
    fn days_skip_days_off_and_holidays() {
        // Friday 1 January 2027.
        let mut s = schedule(ScheduleUnit::Day, Some("2027-01-01"));
        s.days_off = vec![DayOfWeek::Sunday];
        s.holidays = vec!["2027-01-05".into()];
        assert_eq!(
            opens(&s, JOINED, 4),
            [
                "2027-01-01T09:00",
                "2027-01-02T09:00",
                "2027-01-04T09:00",
                "2027-01-06T09:00"
            ]
        );
        // Every second working day: Fri, (Sat) Mon, (Wed) Thu.
        s.every = 2;
        assert_eq!(
            opens(&s, JOINED, 3),
            ["2027-01-01T09:00", "2027-01-04T09:00", "2027-01-07T09:00"]
        );
        // A start on a day off moves to the next working day.
        s.every = 1;
        s.start_date = Some("2027-01-03".into());
        assert_eq!(opens(&s, JOINED, 1), ["2027-01-04T09:00"]);
    }

    #[test]
    fn the_whole_batch_opens_at_one_moment() {
        let s = schedule(ScheduleUnit::Day, Some("2027-01-01"));
        let first = s
            .openings(OffsetDateTime::parse(JOINED, &Rfc3339).unwrap(), 1)
            .unwrap()[0];
        assert_eq!(
            first.to_offset(UtcOffset::UTC).format(&Rfc3339).unwrap(),
            "2027-01-01T03:30:00Z"
        );
    }

    #[test]
    fn months_end_on_their_last_day_and_come_back() {
        let s = schedule(ScheduleUnit::Month, Some("2027-10-31"));
        assert_eq!(
            opens(&s, JOINED, 6),
            [
                "2027-10-31T09:00",
                "2027-11-30T09:00",
                "2027-12-31T09:00",
                "2028-01-31T09:00",
                "2028-02-29T09:00",
                "2028-03-31T09:00"
            ]
        );
    }

    #[test]
    fn a_holiday_moves_one_week_only() {
        let mut s = schedule(ScheduleUnit::Week, Some("2027-01-04"));
        s.holidays = vec!["2027-01-11".into()];
        assert_eq!(
            opens(&s, JOINED, 3),
            ["2027-01-04T09:00", "2027-01-12T09:00", "2027-01-18T09:00"]
        );
    }

    #[test]
    fn hours_pass_midnight_and_skip_days_off() {
        let mut s = schedule(ScheduleUnit::Hour, Some("2027-01-02"));
        s.time = "22:00".into();
        s.days_off = vec![DayOfWeek::Sunday];
        assert_eq!(
            opens(&s, JOINED, 3),
            ["2027-01-02T22:00", "2027-01-02T23:00", "2027-01-04T00:00"]
        );
    }

    #[test]
    fn joining_opens_the_first_group_at_once() {
        let mut s = schedule(ScheduleUnit::Day, None);
        s.modules_per_opening = 2;
        // 20:00 UTC is already the next day in India.
        assert_eq!(
            opens(&s, "2027-01-01T20:00:00Z", 5),
            [
                "2027-01-02T01:30",
                "2027-01-02T01:30",
                "2027-01-03T09:00",
                "2027-01-03T09:00",
                "2027-01-04T09:00"
            ]
        );
    }

    #[test]
    fn impossible_schedules_are_named() {
        let mut s = schedule(ScheduleUnit::Day, Some("2027-02-30"));
        assert!(s.problem().unwrap().contains("2027-02-30"));
        s.start_date = None;
        s.time = "25:00".into();
        assert!(s.problem().is_some());
        s.time = "09:00".into();
        assert_eq!(s.problem(), None);
        s.days_off = (0..7).map(|i| Weekday::Monday.nth_next(i).into()).collect();
        assert!(s.problem().unwrap().contains("day off"));
        assert!(s.openings(OffsetDateTime::UNIX_EPOCH, 3).is_none());
    }
}

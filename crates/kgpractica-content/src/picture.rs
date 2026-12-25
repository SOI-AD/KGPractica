//! Living pictures, `viz:picture@1` (ADR-0055): a drawing whose shapes follow sliders through
//! formulas. [`check`] finds what makes a picture unusable. [`review`] draws it on paper, at many
//! slider positions, and finds what makes it pointless: that report is for authors only.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use crate::formula::{self, Expr};
use crate::panels::{Checker, list, text};

/// The picture's own units. The height is the author's choice.
pub const WIDTH: f64 = 640.0;
const HEIGHT: f64 = 300.0;
/// Copies of all shapes together.
const MAX_COPIES: u64 = 1500;
/// Copies of ready-made objects, which take longer to draw.
const MAX_OBJECTS: u64 = 120;
/// Copies looked at in a review; more are sampled evenly.
const REVIEWED_COPIES: u64 = 400;
/// 0 to 1 once after every change of a slider.
const PULSE: &str = "pulse";
const COMMON: &[&str] = &["when", "opacity", "rotate", "width", "mix", "shade"];

type Values = BTreeMap<String, f64>;

/// The formulas each kind of shape must have.
fn needed(kind: &str) -> &'static [&'static str] {
    match kind {
        "rect" => &["x", "y", "w", "h"],
        "circle" => &["x", "y", "r"],
        "line" => &["x1", "y1", "x2", "y2"],
        "curve" | "text" => &["x", "y"],
        "object" => &["x", "y", "h"],
        _ => &[],
    }
}

fn extra(kind: &str) -> &'static [&'static str] {
    match kind {
        "rect" => &["round"],
        "text" => &["size"],
        "object" => &["flip"],
        _ => &[],
    }
}

struct Shape {
    kind: String,
    /// What each copy counts, with the number of copies.
    repeat: Vec<(String, u64)>,
    along: Option<(String, u64)>,
    lets: Vec<(String, Expr)>,
    fields: Vec<(&'static str, Expr)>,
    points: Vec<(Expr, Expr)>,
}

struct Input {
    id: String,
    min: f64,
    max: f64,
    start: f64,
}

struct Picture {
    height: f64,
    inputs: Vec<Input>,
    values: Vec<(String, Expr)>,
    shapes: Vec<Shape>,
    /// Results and messages: a slider that only changes these still does something.
    others: Vec<Expr>,
}

/// Reads formulas and remembers which names exist so far.
struct Names<'c, 'a> {
    known: BTreeSet<String>,
    c: &'c mut Checker<'a>,
}

impl Names<'_, '_> {
    fn add(&mut self, id: &str, at: String) {
        if id == PULSE || !self.known.insert(id.to_owned()) {
            self.c
                .unknown(at, format!("the name `{id}` is already used"));
        }
    }

    fn formula(&mut self, value: &Value, at: String) -> Option<Expr> {
        let source = match value {
            Value::Number(n) => return n.as_f64().map(Expr::Number),
            other => other.as_str()?,
        };
        let known = |n: &str| n == PULSE || self.known.contains(n);
        match formula::parse(source, &known) {
            Ok(expr) => Some(expr),
            Err(message) => {
                self.c.wrong(at, message);
                None
            }
        }
    }

    /// Named formulas, each of which may use the ones before it.
    fn calculations(&mut self, value: &Value, key: &str, at: &str) -> Vec<(String, Expr)> {
        let mut out = Vec::new();
        for (i, entry) in list(value, key) {
            let at = format!("{at}/{key}/{i}");
            let id = text(entry, "id");
            // Known even when it is wrong, so one mistake is reported once.
            let expr = self.formula(&entry["formula"], format!("{at}/formula"));
            self.add(id, format!("{at}/id"));
            out.push((id.to_owned(), expr.unwrap_or(Expr::Number(1.0))));
        }
        out
    }
}

/// `{name}` in a text shape.
fn placeholders(text: &str) -> impl Iterator<Item = &str> {
    text.split('{')
        .skip(1)
        .filter_map(|part| part.split_once('}').map(|(name, _)| name.trim()))
}

fn read_shape(shape: &Value, at: &str, names: &mut Names<'_, '_>) -> Shape {
    let kind = text(shape, "kind");
    let mut repeat = Vec::new();
    for (i, r) in list(shape, "repeat") {
        names.add(text(r, "id"), format!("{at}/repeat/{i}/id"));
        repeat.push((
            text(r, "id").to_owned(),
            r["count"].as_u64().unwrap_or(1).max(1),
        ));
    }
    let along = shape.get("along").map(|a| {
        names.add(text(a, "id"), format!("{at}/along/id"));
        (
            text(a, "id").to_owned(),
            a["count"].as_u64().unwrap_or(2).max(2),
        )
    });
    let lets = names.calculations(shape, "let", at);
    let mut fields = Vec::new();
    for key in needed(kind) {
        match shape.get(*key) {
            Some(value) => {
                if let Some(expr) = names.formula(value, format!("{at}/{key}")) {
                    fields.push((*key, expr));
                }
            }
            None => names
                .c
                .wrong(at.to_owned(), format!("a `{kind}` needs `{key}`")),
        }
    }
    for key in extra(kind).iter().chain(COMMON) {
        if let Some(expr) = shape
            .get(*key)
            .and_then(|v| names.formula(v, format!("{at}/{key}")))
        {
            fields.push((*key, expr));
        }
    }
    let mut points = Vec::new();
    for (i, point) in list(shape, "points") {
        let mut place =
            |axis: usize| names.formula(&point[axis], format!("{at}/points/{i}/{axis}"));
        if let (Some(x), Some(y)) = (place(0), place(1)) {
            points.push((x, y));
        }
    }
    let missing = match kind {
        "poly" if shape.get("points").is_none() => Some("points"),
        "curve" if along.is_none() => Some("along"),
        "text" if shape.get("text").is_none() => Some("text"),
        "object" if shape.get("name").is_none() => Some("name"),
        _ => None,
    };
    if let Some(key) = missing {
        names
            .c
            .wrong(at.to_owned(), format!("a `{kind}` needs `{key}`"));
    }
    for name in placeholders(text(shape, "text")) {
        if name != PULSE && !names.known.contains(name) {
            names.c.unknown(
                format!("{at}/text"),
                format!("`{{{name}}}` is not a known name"),
            );
        }
    }
    for (one, other) in [("mix", "fill_to"), ("fill_to", "mix")] {
        if shape.get(one).is_some() && shape.get(other).is_none() {
            names
                .c
                .wrong(at.to_owned(), format!("`{one}` also needs `{other}`"));
        }
    }
    Shape {
        kind: kind.to_owned(),
        repeat,
        along,
        lets,
        fields,
        points,
    }
}

fn read(value: &Value, c: &mut Checker<'_>) -> Picture {
    let mut names = Names {
        known: BTreeSet::new(),
        c,
    };
    let mut inputs = Vec::new();
    for (i, input) in list(value, "inputs") {
        let at = format!("/inputs/{i}");
        names.c.range(input, at.clone());
        names.c.within(input, "value", input, &at);
        names.add(text(input, "id"), format!("{at}/id"));
        let n = |key: &str| input[key].as_f64().unwrap_or_default();
        inputs.push(Input {
            id: text(input, "id").to_owned(),
            min: n("min"),
            max: n("max"),
            start: n("value"),
        });
    }
    let values = names.calculations(value, "values", "");
    let shared = names.known.clone();
    let mut copies = 0;
    let mut objects = 0;
    let mut shapes = Vec::new();
    for (i, shape) in list(value, "shapes") {
        let at = format!("/shapes/{i}");
        let read = read_shape(shape, &at, &mut names);
        let count = read.repeat.iter().map(|(_, n)| n).product::<u64>()
            * read.along.as_ref().map_or(1, |(_, n)| *n);
        copies += count;
        if read.kind == "object" {
            objects += count;
        }
        for axis in ["x", "y"] {
            let target = text(&shape["drag"], axis);
            if !target.is_empty() && !inputs.iter().any(|i| i.id == target) {
                names.c.unknown(
                    format!("{at}/drag/{axis}"),
                    format!("`{target}` is not one of the inputs"),
                );
            }
        }
        shapes.push(read);
        // What a shape names is its own.
        names.known.clone_from(&shared);
    }
    if copies > MAX_COPIES {
        names.c.wrong(
            "/shapes".into(),
            format!("the picture draws {copies} shapes; the most is {MAX_COPIES}"),
        );
    }
    if objects > MAX_OBJECTS {
        names.c.wrong(
            "/shapes".into(),
            format!("the picture draws {objects} objects; the most is {MAX_OBJECTS}"),
        );
    }
    let outputs = names.calculations(value, "outputs", "");
    let mut others: Vec<Expr> = outputs.iter().map(|(_, e)| e.clone()).collect();
    for (i, message) in list(value, "messages") {
        others.extend(names.formula(&message["when"], format!("/messages/{i}/when")));
    }
    // A result may use the results before it.
    let values = values.into_iter().chain(outputs).collect();
    Picture {
        height: value["height"].as_f64().unwrap_or(HEIGHT),
        inputs,
        values,
        shapes,
        others,
    }
}

/// What the schema cannot express: names, formulas, and what each kind of shape needs.
pub(crate) fn check(value: &Value, c: &mut Checker<'_>) {
    let picture = read(value, c);
    let right = list(&value["guess"], "options")
        .filter(|(_, o)| o["correct"] == true)
        .count();
    if right != 1 {
        c.wrong(
            "/guess/options".into(),
            "exactly one option must be correct",
        );
    }
    let start = picture.start();
    let mut values = start.clone();
    for (i, (id, expr)) in picture.values.iter().enumerate() {
        match formula::evaluate(expr, &values) {
            Some(v) => values.insert(id.clone(), v),
            None => {
                c.wrong(
                    "/values".into(),
                    format!("formula {} (`{id}`) has no value at the start", i + 1),
                );
                values.insert(id.clone(), 1.0)
            }
        };
    }
}

/// What one copy of a shape looks like at one moment.
enum Seen {
    /// A formula has no value, such as a division by zero.
    Broken(&'static str),
    Hidden,
    Shown {
        inside: bool,
    },
}

impl Picture {
    fn start(&self) -> Values {
        let mut out: Values = self
            .inputs
            .iter()
            .map(|i| (i.id.clone(), i.start))
            .collect();
        out.insert(PULSE.to_owned(), 1.0);
        out
    }

    /// Draws a copy: adds the numbers that a change would show to `numbers`.
    fn draw(&self, shape: &Shape, values: &mut Values, numbers: &mut Vec<f64>) -> Seen {
        for (id, expr) in &shape.lets {
            match formula::evaluate(expr, values) {
                Some(v) => values.insert(id.clone(), v),
                None => values.remove(id),
            };
        }
        let mut at: BTreeMap<&str, f64> = BTreeMap::new();
        // `when` is first: a hidden shape needs no other value.
        if let Some((_, when)) = shape.fields.iter().find(|(k, _)| *k == "when") {
            match formula::evaluate(when, values) {
                None => return Seen::Broken("when"),
                Some(0.0) => {
                    numbers.push(0.0);
                    return Seen::Hidden;
                }
                Some(_) => numbers.push(1.0),
            }
        }
        for (key, expr) in &shape.fields {
            let Some(v) = formula::evaluate(expr, values) else {
                return Seen::Broken(key);
            };
            at.insert(key, v);
            numbers.push(v);
        }
        let mut points = Vec::new();
        for (x, y) in &shape.points {
            let (Some(x), Some(y)) = (formula::evaluate(x, values), formula::evaluate(y, values))
            else {
                return Seen::Broken("points");
            };
            numbers.extend([x, y]);
            points.push((x, y));
        }
        let get = |k: &str| at.get(k).copied().unwrap_or_default();
        let (x, y) = (get("x"), get("y"));
        let (left, top, right, bottom) = match shape.kind.as_str() {
            "rect" => (x, y, x + get("w"), y + get("h")),
            "circle" => {
                let r = get("r");
                (x - r, y - r, x + r, y + r)
            }
            // Its width follows from its height.
            "object" => (x - get("h") / 2.0, y - get("h"), x + get("h") / 2.0, y),
            "line" => (
                get("x1").min(get("x2")),
                get("y1").min(get("y2")) - 0.5,
                get("x1").max(get("x2")),
                get("y1").max(get("y2")) + 0.5,
            ),
            "poly" => points.iter().fold(
                (f64::MAX, f64::MAX, f64::MIN, f64::MIN),
                |(l, t, r, b), (x, y)| (l.min(*x), t.min(*y), r.max(*x), b.max(*y)),
            ),
            // One place of a curve, or where a text stands.
            _ => (x - 1.0, y - 1.0, x + 1.0, y + 1.0),
        };
        if at.get("opacity").is_some_and(|o| *o <= 0.01) || bottom <= top || right < left {
            return Seen::Hidden;
        }
        Seen::Shown {
            inside: right > 0.0 && bottom > 0.0 && left < WIDTH && top < self.height,
        }
    }

    /// Everything a student would see change, as numbers; notes what each shape did.
    fn snapshot(&self, inputs: &Values, notes: &mut [Note]) -> Vec<f64> {
        let mut values = inputs.clone();
        let mut numbers = Vec::new();
        for (id, expr) in &self.values {
            match formula::evaluate(expr, &values) {
                Some(v) => values.insert(id.clone(), v),
                None => values.remove(id),
            };
        }
        for expr in &self.others {
            numbers.push(formula::evaluate(expr, &values).unwrap_or(f64::MAX));
        }
        let copies = |s: &Shape| -> Vec<(String, u64)> {
            s.repeat.iter().cloned().chain(s.along.clone()).collect()
        };
        let total: u64 = self
            .shapes
            .iter()
            .map(|s| copies(s).iter().map(|(_, n)| n).product::<u64>())
            .sum();
        // An odd stride does not always hit the same column of a grid.
        let stride = (total / REVIEWED_COPIES + 1) | 1;
        for (shape, note) in self.shapes.iter().zip(notes) {
            let counts = copies(shape);
            let all: u64 = counts.iter().map(|(_, n)| n).product();
            for copy in (0..all).step_by(usize::try_from(stride).unwrap_or(1)) {
                let mut own = values.clone();
                let mut rest = copy;
                for (id, n) in &counts {
                    #[allow(clippy::cast_precision_loss)]
                    own.insert(id.clone(), (rest % n) as f64);
                    rest /= n;
                }
                match self.draw(shape, &mut own, &mut numbers) {
                    Seen::Broken(key) => {
                        numbers.push(f64::MAX);
                        if note.broken.is_none() {
                            note.broken = Some((key, inputs.clone()));
                        }
                    }
                    Seen::Hidden => {}
                    Seen::Shown { inside } => {
                        note.shown = true;
                        note.inside |= inside;
                    }
                }
            }
        }
        numbers
    }
}

#[derive(Default)]
struct Note {
    shown: bool,
    inside: bool,
    broken: Option<(&'static str, Values)>,
}

/// What makes a valid picture pointless or partly broken, one sentence each. Every slider is
/// tried at five places, with the others at their start, low, middle and high.
pub fn review(value: &Value) -> Vec<String> {
    let mut diags = crate::diagnostics::ContentDiagnostics::default();
    let picture = read(
        value,
        &mut Checker {
            file: "",
            diags: &mut diags,
        },
    );
    if diags.has_errors() {
        return Vec::new(); // `check` reports these.
    }
    let mut notes: Vec<Note> = picture.shapes.iter().map(|_| Note::default()).collect();
    let start = picture.start();
    let place = |share: f64| -> Values {
        let mut out = start.clone();
        for i in &picture.inputs {
            out.insert(i.id.clone(), i.min + (i.max - i.min) * share);
        }
        out
    };
    let mut out = Vec::new();
    let first = picture.snapshot(&start, &mut notes);
    let nothing_at_start = !notes.iter().any(|n| n.inside);
    for pulse in [0.1, 0.3, 0.5, 0.7, 0.9] {
        let mut values = start.clone();
        values.insert(PULSE.to_owned(), pulse);
        picture.snapshot(&values, &mut notes);
    }
    let bases = [start.clone(), place(0.0), place(0.5), place(1.0)];
    for input in &picture.inputs {
        let mut works = false;
        for base in &bases {
            let mut before: Option<Vec<f64>> = None;
            for share in [0.0, 0.25, 0.5, 0.75, 1.0] {
                let mut values = base.clone();
                values.insert(
                    input.id.clone(),
                    input.min + (input.max - input.min) * share,
                );
                let now = picture.snapshot(&values, &mut notes);
                works |= before.is_some_and(|b| b != now);
                before = Some(now);
            }
        }
        if !works {
            out.push(format!(
                "the slider `{}` changes nothing in the picture",
                input.id
            ));
        }
    }
    if first.is_empty() || nothing_at_start {
        out.push("nothing can be seen at the starting values".into());
    }
    for (i, note) in notes.iter().enumerate() {
        if let Some((key, at)) = &note.broken {
            let when: Vec<String> = at
                .iter()
                .filter(|(k, _)| *k != PULSE)
                .map(|(k, v)| format!("{k} = {}", (v * 100.0).round() / 100.0))
                .collect();
            out.push(format!(
                "shape {} has no value for `{key}` when {}",
                i + 1,
                when.join(", ")
            ));
        } else if !note.shown {
            out.push(format!("shape {} is never shown", i + 1));
        } else if !note.inside {
            out.push(format!("shape {} is always outside the picture", i + 1));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::diagnostics::ContentDiagnostics;

    /// Water rising in a tank.
    fn tank() -> Value {
        json!({
            "description": "Open the tap.",
            "alt": "A tank that fills with water.",
            "guess": {"question": "?", "after": "Try.", "options": [
                {"text": "a", "correct": true}, {"text": "b"}]},
            "inputs": [{"id": "tap", "label": "Tap", "min": 0, "max": 10, "step": 1, "value": 2}],
            "values": [{"id": "level", "formula": "tap * 20"}],
            "shapes": [
                {"kind": "rect", "x": 200, "y": "280 - level", "w": 200, "h": "level", "fill": "sky"},
                {"kind": "circle", "repeat": [{"id": "k", "count": 5}],
                 "let": [{"id": "fall", "formula": "smooth(pulse * 2 - k / 5)"}],
                 "when": "pulse < 1", "x": 300, "y": "20 + fall * 200", "r": 4, "fill": "blue"},
                {"kind": "text", "x": 300, "y": 20, "text": "{level} litres"}
            ]
        })
    }

    fn errors(value: &Value) -> Vec<String> {
        let mut diags = ContentDiagnostics::default();
        check(
            value,
            &mut Checker {
                file: "p.json",
                diags: &mut diags,
            },
        );
        diags.diagnostics.iter().map(ToString::to_string).collect()
    }

    fn with(path: &str, new: Value) -> Value {
        let mut v = tank();
        let (parent, key) = path.rsplit_once('/').unwrap();
        let parent = v.pointer_mut(parent).unwrap();
        match key.parse::<usize>() {
            Ok(i) => parent[i] = new,
            Err(_) => parent[key] = new,
        }
        v
    }

    #[test]
    fn a_good_picture_passes_both() {
        assert_eq!(errors(&tank()), Vec::<String>::new());
        assert_eq!(review(&tank()), Vec::<String>::new());
    }

    #[test]
    fn mistakes_are_named_with_their_place() {
        for (path, new, expected) in [
            ("/shapes/0/y", json!("280 - lvl"), "`lvl`"),
            ("/shapes/0/kind", json!("line"), "a `line` needs `x1`"),
            ("/shapes/2/text", json!("{litres}"), "`{litres}`"),
            (
                "/shapes/0/drag",
                json!({"y": "level"}),
                "`level` is not one of the inputs",
            ),
            (
                "/shapes/0/mix",
                json!("tap / 10"),
                "`mix` also needs `fill_to`",
            ),
            (
                "/shapes/0",
                json!({"kind": "object", "x": 1, "y": 1, "h": 1}),
                "a `object` needs `name`",
            ),
            (
                "/shapes/0",
                json!({"kind": "object", "name": "tree", "x": 1, "y": 1, "h": 1, "repeat": [{"id": "k", "count": 150}]}),
                "the most is 120",
            ),
            ("/values/0/id", json!("tap"), "already used"),
            ("/values/0/id", json!("pulse"), "already used"),
            (
                "/values/0/formula",
                json!("1 / (tap - 2)"),
                "no value at the start",
            ),
            ("/inputs/0/value", json!(11), "outside its range"),
            (
                "/guess/options",
                json!([{"text": "a"}, {"text": "b"}]),
                "exactly one option",
            ),
            (
                "/shapes/1/repeat",
                json!([{"id": "k", "count": 200}, {"id": "j", "count": 200}]),
                "the most is 1500",
            ),
        ] {
            let found = errors(&with(path, new));
            assert!(
                found.iter().any(|e| e.contains(expected)),
                "{path}: {found:?}"
            );
        }
        // A name of one shape is unknown to the next one.
        assert!(!errors(&with("/shapes/2/y", json!("fall"))).is_empty());
    }

    #[test]
    fn a_review_finds_what_a_student_would_not_see() {
        for (path, new, expected) in [
            ("/values/0/formula", json!(40), "`tap` changes nothing"),
            ("/shapes/0/x", json!(900), "shape 1 is always outside"),
            (
                "/shapes/0/when",
                json!("tap > 10"),
                "shape 1 is never shown",
            ),
            (
                "/shapes/0/w",
                json!("200 / (tap - 5)"),
                "shape 1 has no value for `w` when tap = 5",
            ),
        ] {
            let found = review(&with(path, new));
            assert!(
                found.iter().any(|e| e.contains(expected)),
                "{path}: {found:?}"
            );
        }
    }

    #[test]
    fn a_slider_that_only_matters_later_is_fine() {
        // Nothing falls at the start, so the limit does nothing until time passes.
        let v = json!({
            "guess": {"options": [{"correct": true}]},
            "inputs": [
                {"id": "t", "min": 0, "max": 6, "value": 0},
                {"id": "limit", "min": 5, "max": 40, "value": 20}],
            "shapes": [{"kind": "rect", "repeat": [{"id": "k", "count": 6}],
                "x": "k * 40", "y": "if(and(t > k, pick(k, 12, 25, 8, 38, 20, 31) > limit), 200, 100)",
                "w": 20, "h": 20}]
        });
        assert_eq!(errors(&v), Vec::<String>::new());
        assert_eq!(review(&v), Vec::<String>::new());
    }
}

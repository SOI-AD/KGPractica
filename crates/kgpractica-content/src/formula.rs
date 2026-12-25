//! The formula language of `viz:lab@1` (ADR-0040) and `viz:picture@1` (ADR-0055): arithmetic over named numbers and a fixed
//! list of functions. The frontend has the same parser in `src/viz/panels/formula.ts`; both are
//! tested against `test-fixtures/formula-vectors.json`.

use std::collections::BTreeMap;

const MAX_LENGTH: usize = 200;
const MAX_DEPTH: usize = 40;

#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Number(f64),
    Name(String),
    Negate(Box<Expr>),
    Binary(Op, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Add,
    Subtract,
    Multiply,
    Divide,
    Remainder,
    Power,
    Less,
    LessEqual,
    Greater,
    GreaterEqual,
    Equal,
    NotEqual,
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Number(f64),
    Name(String),
    Symbol(&'static str),
}

const SYMBOLS: &[&str] = &[
    "<=", ">=", "==", "!=", "<", ">", "+", "-", "*", "/", "%", "^", "(", ")", ",",
];

/// The number of arguments a function takes: at least, and at most.
fn arity(name: &str) -> Option<(usize, usize)> {
    Some(match name {
        "abs" | "round" | "floor" | "ceil" | "sqrt" | "exp" | "ln" | "log10" | "sin" | "cos"
        | "tan" | "not" | "smooth" | "noise" => (1, 1),
        "min" | "max" | "and" | "or" => (1, 8),
        "if" => (3, 3),
        "pick" => (2, 33),
        _ => return None,
    })
}

fn tokens(text: &str) -> Result<Vec<Token>, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    let digits = |mut at: usize| {
        while bytes.get(at).is_some_and(u8::is_ascii_digit) {
            at += 1;
        }
        at
    };
    let bad_number = || "a number is not written correctly".to_owned();
    while let Some(&c) = bytes.get(i) {
        if c == b' ' {
            i += 1;
        } else if c.is_ascii_digit() || c == b'.' {
            let start = i;
            i = digits(i);
            if bytes.get(i) == Some(&b'.') {
                i = digits(i + 1);
            }
            if bytes.get(i) == Some(&b'e') {
                let sign = usize::from(matches!(bytes.get(i + 1), Some(b'+' | b'-')));
                let end = digits(i + 1 + sign);
                if end == i + 1 + sign {
                    return Err(bad_number());
                }
                i = end;
            }
            out.push(Token::Number(
                text[start..i].parse().map_err(|_| bad_number())?,
            ));
        } else if c.is_ascii_lowercase() {
            let start = i;
            while bytes
                .get(i)
                .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
            {
                i += 1;
            }
            out.push(Token::Name(text[start..i].to_owned()));
        } else if let Some(symbol) = SYMBOLS
            .iter()
            .find(|s| bytes[i..].starts_with(s.as_bytes()))
        {
            out.push(Token::Symbol(symbol));
            i += symbol.len();
        } else {
            return Err(format!("unexpected character at position {}", i + 1));
        }
    }
    Ok(out)
}

struct Parser {
    tokens: Vec<Token>,
    at: usize,
    depth: usize,
}

impl Parser {
    fn take(&mut self, symbols: &[&'static str]) -> Option<&'static str> {
        match self.tokens.get(self.at) {
            Some(Token::Symbol(s)) if symbols.contains(s) => {
                self.at += 1;
                Some(s)
            }
            _ => None,
        }
    }

    fn expect(&mut self, symbol: &'static str) -> Result<(), String> {
        self.take(&[symbol])
            .map(|_| ())
            .ok_or_else(|| format!("`{symbol}` is missing"))
    }

    fn deeper(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err("the formula is nested too deeply".into());
        }
        Ok(())
    }

    fn comparison(&mut self) -> Result<Expr, String> {
        let left = self.sum()?;
        let op = match self.take(&["<=", ">=", "==", "!=", "<", ">"]) {
            Some("<=") => Op::LessEqual,
            Some(">=") => Op::GreaterEqual,
            Some("==") => Op::Equal,
            Some("!=") => Op::NotEqual,
            Some("<") => Op::Less,
            Some(_) => Op::Greater,
            None => return Ok(left),
        };
        let right = self.sum()?;
        Ok(Expr::Binary(op, Box::new(left), Box::new(right)))
    }

    fn sum(&mut self) -> Result<Expr, String> {
        let mut left = self.product()?;
        while let Some(symbol) = self.take(&["+", "-"]) {
            let op = if symbol == "+" { Op::Add } else { Op::Subtract };
            left = Expr::Binary(op, Box::new(left), Box::new(self.product()?));
        }
        Ok(left)
    }

    fn product(&mut self) -> Result<Expr, String> {
        let mut left = self.unary()?;
        while let Some(symbol) = self.take(&["*", "/", "%"]) {
            let op = match symbol {
                "*" => Op::Multiply,
                "/" => Op::Divide,
                _ => Op::Remainder,
            };
            left = Expr::Binary(op, Box::new(left), Box::new(self.unary()?));
        }
        Ok(left)
    }

    /// `-` binds less tightly than `^`, so `-2 ^ 2` is -4 and `2 ^ -1` is a half. Every nested
    /// part of a formula passes through here, so this is where the depth is counted.
    fn unary(&mut self) -> Result<Expr, String> {
        self.deeper()?;
        let result = if self.take(&["-"]).is_some() {
            Expr::Negate(Box::new(self.unary()?))
        } else {
            let base = self.atom()?;
            if self.take(&["^"]).is_some() {
                Expr::Binary(Op::Power, Box::new(base), Box::new(self.unary()?))
            } else {
                base
            }
        };
        self.depth -= 1;
        Ok(result)
    }

    fn atom(&mut self) -> Result<Expr, String> {
        if self.take(&["("]).is_some() {
            let inner = self.comparison()?;
            self.expect(")")?;
            return Ok(inner);
        }
        match self.tokens.get(self.at).cloned() {
            Some(Token::Number(n)) => {
                self.at += 1;
                Ok(Expr::Number(n))
            }
            Some(Token::Name(name)) => {
                self.at += 1;
                if self.take(&["("]).is_none() {
                    return Ok(Expr::Name(name));
                }
                let (least, most) =
                    arity(&name).ok_or_else(|| format!("`{name}` is not a known function"))?;
                let mut args = vec![self.comparison()?];
                while self.take(&[","]).is_some() {
                    args.push(self.comparison()?);
                }
                self.expect(")")?;
                if args.len() < least || args.len() > most {
                    return Err(format!("`{name}` has the wrong number of values"));
                }
                Ok(Expr::Call(name, args))
            }
            Some(Token::Symbol(s)) => Err(format!("`{s}` is not expected here")),
            None => Err("the formula is not finished".into()),
        }
    }
}

/// Parses a formula. `known` says which names it may use.
pub fn parse(text: &str, known: &dyn Fn(&str) -> bool) -> Result<Expr, String> {
    if text.len() > MAX_LENGTH {
        return Err(format!(
            "the formula is longer than {MAX_LENGTH} characters"
        ));
    }
    let mut parser = Parser {
        tokens: tokens(text)?,
        at: 0,
        depth: 0,
    };
    let expr = parser.comparison()?;
    if parser.at < parser.tokens.len() {
        return Err("there is something extra at the end of the formula".into());
    }
    check_names(&expr, known)?;
    Ok(expr)
}

fn check_names(expr: &Expr, known: &dyn Fn(&str) -> bool) -> Result<(), String> {
    match expr {
        Expr::Number(_) => Ok(()),
        Expr::Name(name) if known(name) => Ok(()),
        Expr::Name(name) => Err(format!("`{name}` is not an input or an earlier result")),
        Expr::Negate(inner) => check_names(inner, known),
        Expr::Binary(_, a, b) => check_names(a, known).and_then(|()| check_names(b, known)),
        Expr::Call(_, args) => args.iter().try_for_each(|a| check_names(a, known)),
    }
}

/// The formula's value; `None` when it has none (division by zero, or too large).
pub fn evaluate(expr: &Expr, values: &BTreeMap<String, f64>) -> Option<f64> {
    let truth = |b: bool| if b { 1.0 } else { 0.0 };
    let value = match expr {
        Expr::Number(n) => *n,
        Expr::Name(name) => *values.get(name)?,
        Expr::Negate(inner) => -evaluate(inner, values)?,
        Expr::Binary(op, a, b) => {
            let (a, b) = (evaluate(a, values)?, evaluate(b, values)?);
            match op {
                Op::Add => a + b,
                Op::Subtract => a - b,
                Op::Multiply => a * b,
                Op::Divide => a / b,
                Op::Remainder => a % b,
                Op::Power => a.powf(b),
                Op::Less => truth(a < b),
                Op::LessEqual => truth(a <= b),
                Op::Greater => truth(a > b),
                Op::GreaterEqual => truth(a >= b),
                Op::Equal => truth(a == b),
                Op::NotEqual => truth(a != b),
            }
        }
        // Only the chosen branch is worked out, so `if` can guard a division.
        Expr::Call(name, args) if name == "if" => {
            let chosen = if evaluate(args.first()?, values)? == 0.0 {
                2
            } else {
                1
            };
            evaluate(args.get(chosen)?, values)?
        }
        Expr::Call(name, args) => {
            let args = args
                .iter()
                .map(|a| evaluate(a, values))
                .collect::<Option<Vec<f64>>>()?;
            let x = *args.first()?;
            match name.as_str() {
                "abs" => x.abs(),
                "round" => (x + 0.5).floor(),
                "floor" => x.floor(),
                "ceil" => x.ceil(),
                "sqrt" => x.sqrt(),
                "exp" => x.exp(),
                "ln" => x.ln(),
                "log10" => x.log10(),
                "sin" => x.sin(),
                "cos" => x.cos(),
                "tan" => x.tan(),
                "not" => truth(x == 0.0),
                // An easy start and end between 0 and 1.
                "smooth" => {
                    let t = x.clamp(0.0, 1.0);
                    t * t * (3.0 - 2.0 * t)
                }
                // Looks random and is always the same for the same number.
                "noise" => {
                    let n = (x * 12.9898 + 78.233).sin() * 43758.5453;
                    n - n.floor()
                }
                // The value at a place in a list, counted from 0. Past the end, the last one.
                "pick" => {
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let at = x.clamp(0.0, (args.len() - 2) as f64).floor() as usize;
                    *args.get(at + 1)?
                }
                "min" => args.iter().copied().fold(f64::INFINITY, f64::min),
                "max" => args.iter().copied().fold(f64::NEG_INFINITY, f64::max),
                "and" => truth(args.iter().all(|a| *a != 0.0)),
                "or" => truth(args.iter().any(|a| *a != 0.0)),
                _ => return None,
            }
        }
    };
    value.is_finite().then_some(value)
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    #[test]
    fn follows_the_shared_examples() {
        let shared: Value =
            serde_json::from_str(include_str!("../../../test-fixtures/formula-vectors.json"))
                .unwrap();
        let values: BTreeMap<String, f64> = shared["names"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.as_f64().unwrap()))
            .collect();
        let known = |n: &str| values.contains_key(n);
        for pair in shared["values"].as_array().unwrap() {
            let (text, expected) = (pair[0].as_str().unwrap(), pair[1].as_f64().unwrap());
            let got = evaluate(&parse(text, &known).expect(text), &values).expect(text);
            assert!((got - expected).abs() < 1e-9, "{text}: {got}");
        }
        for text in shared["undefined"].as_array().unwrap() {
            let text = text.as_str().unwrap();
            let expr = parse(text, &known).expect(text);
            assert_eq!(evaluate(&expr, &values), None, "{text}");
        }
        for text in shared["invalid"].as_array().unwrap() {
            let text = text.as_str().unwrap();
            assert!(parse(text, &known).is_err(), "{text}");
        }
    }

    #[test]
    fn long_and_deep_formulas_are_refused() {
        let known = |_: &str| false;
        assert!(parse(&"1+".repeat(150), &known).is_err());
        assert!(parse(&format!("{}1{}", "(".repeat(60), ")".repeat(60)), &known).is_err());
        assert!(parse(&format!("{}1", "-".repeat(150)), &known).is_err());
        assert!(parse("1 + é", &known).is_err());
    }
}

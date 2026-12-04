//! OpenUI Lang, the part of `@openuidev/lang-core` 0.3.2 `createParser(..).parse` that the contract in
//! `packages/shared/src/genui.ts` can reach, ported function for function: `preprocess` (`stripFences`,
//! `stripComments`), `autoClose`, `tokenize`, `split`, the Pratt `parseExpression`, and the materialising of
//! `root` through its references (`resolveRef`: a cycle or an unknown name is unresolved, a statement nothing
//! reaches is orphaned). Positional arguments become named props through the component table in `contract.rs`.
//!
//! What lang-core does at render time (`evaluateElementProps`, with `store: null` and no state) happens here while
//! materialising, since there is no state to wait for: operators, ternaries, member and index access over
//! literals, `Action([...])` plans, and the pure builtins (`Count`, `First`, `Last`, `Sum`, `Avg`, `Min`, `Max`,
//! `Round`, `Abs`, `Floor`, `Ceil`). Not ported, because nothing here can use them: `Query`, `Mutation`, `$state`
//! (reads as null), `Each`, `Sort`, `Filter`. `@OpenUrl`, `@Set`, `@Reset` and `@Run` parse and then do nothing,
//! like the desktop (`genuiActionEvents`).


mod expr;
mod source;
mod tokens;

use std::collections::{HashMap, HashSet};

pub use expr::{Ast, Op, js_number, parse_expression};
use expr::is_builtin;
pub use source::{auto_close, preprocess, strip_comments, strip_fences};
pub use tokens::{RawStatement, Tok, split, tokenize};


/// A materialised value: what a prop holds once references are inlined and expressions evaluated.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Value>),
    Obj(Vec<(String, Value)>),
    /// A component the contract knows, with its positional arguments mapped to prop names.
    Element(Element),
    /// `Action([...])`: its steps.
    Plan(Vec<Step>),
    /// One step of a plan, outside `Action`.
    Step(Step),
}

/// An action step. Only [`Step::ToAssistant`] does anything.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    ToAssistant {
        message: String,
        context: Option<String>,
    },
    /// `Run`, `OpenUrl`, `Set`, `Reset`: parsed, never executed.
    Other(&'static str),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    pub name: String,
    pub props: Vec<(&'static str, Value)>,
    /// The statement the element came from (`statementId`).
    pub statement: String,
}

impl Element {
    pub fn prop(&self, name: &str) -> Option<&Value> {
        self.props.iter().find(|(key, _)| *key == name).map(|(_, value)| value)
    }
}

/// How a component maps positional arguments: its prop names in order, and a validation per prop
/// (`compileSchema` and lang-core's leaf validation).
#[derive(Clone, Copy, Debug)]
pub struct Param {
    pub name: &'static str,
    pub required: bool,
    pub kind: Kind,
}

/// The JSON-schema leaf a prop has, as lang-core's `validateSchemaValue` can check it. `Other` is anything it skips
/// (a union, a tuple, an object): Zod decides those later.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Str,
    Num,
    Enum(&'static [&'static str]),
    StrArray,
    NumArray,
    Other,
}

/// The outcome of a parse: the root and what the parser saw.
#[derive(Clone, Debug, PartialEq)]
pub struct Parsed {
    pub root: Option<Element>,
    pub incomplete: bool,
    pub unresolved: Vec<String>,
    pub orphaned: Vec<String>,
    pub statements: usize,
}

impl Parsed {
    fn empty(incomplete: bool) -> Self {
        Self { root: None, incomplete, unresolved: Vec::new(), orphaned: Vec::new(), statements: 0 }
    }
}

/// The component table the parser maps arguments with.
pub type Table = fn(&str) -> Option<&'static [Param]>;

/// `parse`: OpenUI Lang to its root element, mapping arguments with `table`. The entry is the statement named
/// `root`, else the first statement that is a component (lang-core's `pickEntryId`).
pub fn parse(input: &str, table: Table) -> Parsed {
    let text = preprocess(input);
    if text.is_empty() {
        return Parsed::empty(true);
    }
    let (closed, incomplete) = auto_close(&text);
    let statements = split(&tokenize(&closed));
    if statements.is_empty() {
        return Parsed::empty(incomplete);
    }
    let mut order: Vec<String> = Vec::new();
    let mut by_id: HashMap<String, (bool, Ast)> = HashMap::new();
    for statement in &statements {
        let ast = parse_expression(&statement.tokens);
        if !by_id.contains_key(&statement.id) {
            order.push(statement.id.clone());
        }
        by_id.insert(statement.id.clone(), (statement.is_state, ast));
    }
    let is_component_statement = |id: &String| {
        let (is_state, ast) = &by_id[id];
        !*is_state && matches!(ast, Ast::Comp(name, _) if !is_builtin(name) && name != "Query" && name != "Mutation")
    };
    let entry = if by_id.contains_key("root") {
        "root".to_string()
    } else {
        order.iter().find(|id| is_component_statement(id)).cloned().unwrap_or_else(|| order[0].clone())
    };
    let mut ctx = Context {
        symbols: by_id.iter().map(|(id, (_, ast))| (id.clone(), ast.clone())).collect(),
        table,
        visited: HashSet::new(),
        unresolved: Vec::new(),
        unreached: order
            .iter()
            .filter(|id| {
                **id != entry && !by_id[*id].0 && !matches!(&by_id[*id].1, Ast::Comp(name, _) if name == "Query" || name == "Mutation")
            })
            .cloned()
            .collect(),
        statement: entry.clone(),
        budget: NODE_BUDGET,
    };
    let root_ast = ctx.symbols[&entry].clone();
    let value = ctx.value(&root_ast);
    let root = match value {
        Value::Element(mut element) => {
            element.statement = entry;
            Some(element)
        }
        _ => None,
    };
    let orphaned: Vec<String> = order.iter().filter(|id| ctx.unreached.contains(*id)).cloned().collect();
    Parsed { root, incomplete, unresolved: ctx.unresolved, orphaned, statements: order.len() }
}

/// Elements materialised at most, so a block whose references fan out (`a = [b, b]`, `b = [c, c]`...) ends.
const NODE_BUDGET: usize = 20_000;

struct Context {
    symbols: HashMap<String, Ast>,
    table: Table,
    visited: HashSet<String>,
    unresolved: Vec<String>,
    unreached: HashSet<String>,
    statement: String,
    budget: usize,
}

impl Context {
    /// `resolveRef`: a name's statement, inlined; a cycle or an unknown name is unresolved.
    fn resolve(&mut self, name: &str) -> Value {
        if self.visited.contains(name) || !self.symbols.contains_key(name) {
            self.unresolved.push(name.to_string());
            return Value::Null;
        }
        let target = self.symbols[name].clone();
        self.unreached.remove(name);
        if matches!(&target, Ast::Comp(callee, _) if callee == "Query" || callee == "Mutation") {
            return Value::Null;
        }
        self.visited.insert(name.to_string());
        let previous = std::mem::replace(&mut self.statement, name.to_string());
        let mut value = self.value(&target);
        if let Value::Element(element) = &mut value {
            element.statement = name.to_string();
        }
        self.statement = previous;
        self.visited.remove(name);
        value
    }

    /// `materializeValue` and `evaluate` together.
    fn value(&mut self, node: &Ast) -> Value {
        if self.budget == 0 {
            return Value::Null;
        }
        self.budget -= 1;
        match node {
            Ast::Ref(name) => self.resolve(name),
            Ast::Str(value) => Value::Str(value.clone()),
            Ast::Num(value) => Value::Num(*value),
            Ast::Bool(value) => Value::Bool(*value),
            Ast::Null | Ast::StateRef(_) | Ast::Assign(..) => Value::Null,
            Ast::Arr(els) => {
                let mut items = Vec::new();
                for element in els {
                    let value = self.value(element);
                    if value == Value::Null && matches!(element, Ast::Comp(..) | Ast::Ref(_)) {
                        continue;
                    }
                    items.push(value);
                }
                Value::Arr(items)
            }
            Ast::Obj(entries) => Value::Obj(entries.iter().map(|(key, value)| (key.clone(), self.value(value))).collect()),
            Ast::Comp(name, args) => self.call(name, args),
            Ast::Bin(op, left, right) => {
                let (left, right) = (self.value(left), self.value(right));
                binary(*op, left, right)
            }
            Ast::Not(operand) => Value::Bool(!truthy(&self.value(operand))),
            Ast::Neg(operand) => Value::Num(-to_number(&self.value(operand))),
            Ast::Ternary(cond, then, otherwise) => {
                if truthy(&self.value(cond)) {
                    self.value(then)
                } else {
                    self.value(otherwise)
                }
            }
            Ast::Member(object, field) => match self.value(object) {
                Value::Obj(entries) => entries.into_iter().find(|(key, _)| key == field).map(|(_, value)| value).unwrap_or(Value::Null),
                Value::Arr(items) if field == "length" => Value::Num(items.len() as f64),
                Value::Str(text) if field == "length" => Value::Num(text.encode_utf16().count() as f64),
                _ => Value::Null,
            },
            Ast::Index(object, index) => {
                let (object, index) = (self.value(object), self.value(index));
                match (object, index) {
                    (Value::Arr(items), Value::Num(at)) if at >= 0.0 && at.fract() == 0.0 => {
                        items.into_iter().nth(at as usize).unwrap_or(Value::Null)
                    }
                    (Value::Obj(entries), key) => {
                        let key = to_text(&key);
                        entries.into_iter().find(|(name, _)| *name == key).map(|(_, value)| value).unwrap_or(Value::Null)
                    }
                    _ => Value::Null,
                }
            }
        }
    }

    fn call(&mut self, name: &str, args: &[Ast]) -> Value {
        match name {
            "Action" => {
                let steps = match args.first().map(|arg| self.value(arg)) {
                    Some(Value::Arr(items)) => items,
                    _ => Vec::new(),
                };
                Value::Plan(
                    steps
                        .into_iter()
                        .filter_map(|step| match step {
                            Value::Step(step) => Some(step),
                            _ => None,
                        })
                        .collect(),
                )
            }
            "ToAssistant" => {
                let message = args.first().map(|arg| to_text(&self.value(arg))).unwrap_or_default();
                let context = args.get(1).map(|arg| to_text(&self.value(arg)));
                Value::Step(Step::ToAssistant { message, context })
            }
            "Run" => Value::Step(Step::Other("run")),
            "OpenUrl" => Value::Step(Step::Other("open_url")),
            "Set" => Value::Step(Step::Other("set")),
            "Reset" => Value::Step(Step::Other("reset")),
            "Query" | "Mutation" => Value::Null,
            _ if is_builtin(name) => self.builtin(name, args),
            _ => self.component(name, args),
        }
    }

    fn builtin(&mut self, name: &str, args: &[Ast]) -> Value {
        let values: Vec<Value> = args.iter().map(|arg| self.value(arg)).collect();
        let list = |value: Option<&Value>| match value {
            Some(Value::Arr(items)) => Some(items.clone()),
            _ => None,
        };
        let number = |value: Option<&Value>| value.map(to_number).unwrap_or(0.0);
        match name {
            "Count" => Value::Num(list(values.first()).map_or(0, |items| items.len()) as f64),
            "First" => list(values.first()).and_then(|items| items.into_iter().next()).unwrap_or(Value::Null),
            "Last" => list(values.first()).and_then(|items| items.into_iter().last()).unwrap_or(Value::Null),
            "Sum" => Value::Num(list(values.first()).map_or(0.0, |items| items.iter().map(to_number).sum())),
            "Avg" => Value::Num(match list(values.first()) {
                Some(items) if !items.is_empty() => items.iter().map(to_number).sum::<f64>() / items.len() as f64,
                _ => 0.0,
            }),
            "Min" => Value::Num(match list(values.first()) {
                Some(items) if !items.is_empty() => items.iter().map(to_number).fold(f64::INFINITY, f64::min),
                _ => 0.0,
            }),
            "Max" => Value::Num(match list(values.first()) {
                Some(items) if !items.is_empty() => items.iter().map(to_number).fold(f64::NEG_INFINITY, f64::max),
                _ => 0.0,
            }),
            "Round" => {
                let factor = 10f64.powf(values.get(1).map_or(0.0, to_number));
                Value::Num(((number(values.first()) * factor) + 0.5).floor() / factor)
            }
            "Abs" => Value::Num(number(values.first()).abs()),
            "Floor" => Value::Num(number(values.first()).floor()),
            "Ceil" => Value::Num(number(values.first()).ceil()),
            _ => Value::Null,
        }
    }

    /// A catalog component: positional arguments to named props, then lang-core's leaf validation (a wrong leaf on
    /// an optional prop is pruned, on a required one drops the component; a missing required prop drops it too).
    fn component(&mut self, name: &str, args: &[Ast]) -> Value {
        let Some(params) = (self.table)(name) else { return Value::Null };
        let mut props: Vec<(&'static str, Value)> = Vec::new();
        for (param, arg) in params.iter().zip(args) {
            let mut value = self.value(arg);
            if !leaf_ok(&mut value, param.kind) {
                if param.required {
                    return Value::Null;
                }
                continue;
            }
            props.push((param.name, value));
        }
        let missing = params.iter().any(|param| {
            param.required && !matches!(props.iter().find(|(key, _)| *key == param.name), Some((_, value)) if *value != Value::Null)
        });
        if missing {
            return Value::Null;
        }
        Value::Element(Element { name: name.to_string(), props, statement: self.statement.clone() })
    }
}

/// `validateSchemaValue` for a leaf: a null passes; a scalar must be its type (and in its enum); a list of scalars
/// loses the items that are not (array items are always pruned). Enums are only checked on a finished block in
/// lang-core; this port parses finished text, so it always checks.
fn leaf_ok(value: &mut Value, kind: Kind) -> bool {
    if *value == Value::Null {
        return true;
    }
    match kind {
        Kind::Str => matches!(value, Value::Str(_)),
        Kind::Num => matches!(value, Value::Num(_)),
        Kind::Enum(allowed) => matches!(value, Value::Str(text) if allowed.contains(&text.as_str())),
        Kind::StrArray => match value {
            Value::Arr(items) => {
                items.retain(|item| matches!(item, Value::Str(_)));
                true
            }
            _ => false,
        },
        Kind::NumArray => match value {
            Value::Arr(items) => {
                items.retain(|item| matches!(item, Value::Num(_)));
                true
            }
            _ => false,
        },
        Kind::Other => true,
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Num(number) => *number != 0.0 && !number.is_nan(),
        Value::Str(text) => !text.is_empty(),
        _ => true,
    }
}

/// `toNumber`.
fn to_number(value: &Value) -> f64 {
    match value {
        Value::Num(number) => *number,
        Value::Str(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() { 0.0 } else { trimmed.parse::<f64>().unwrap_or(0.0) }
        }
        Value::Bool(flag) => f64::from(u8::from(*flag)),
        _ => 0.0,
    }
}

/// JavaScript's `String(value)` for what a prop can hold.
pub fn to_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::Bool(flag) => flag.to_string(),
        Value::Num(number) => js_number(*number),
        Value::Str(text) => text.clone(),
        Value::Arr(items) => items.iter().map(to_text).collect::<Vec<_>>().join(","),
        _ => "[object Object]".to_string(),
    }
}

fn binary(op: Op, left: Value, right: Value) -> Value {
    match op {
        Op::Add => match (&left, &right) {
            (Value::Str(_), _) | (_, Value::Str(_)) => Value::Str(format!("{}{}", to_text(&left), to_text(&right))),
            _ => Value::Num(to_number(&left) + to_number(&right)),
        },
        Op::Sub => Value::Num(to_number(&left) - to_number(&right)),
        Op::Mul => Value::Num(to_number(&left) * to_number(&right)),
        Op::Div => Value::Num(to_number(&left) / to_number(&right)),
        Op::Rem => Value::Num(to_number(&left) % to_number(&right)),
        Op::Eq => Value::Bool(loose_eq(&left, &right)),
        Op::Ne => Value::Bool(!loose_eq(&left, &right)),
        Op::Gt => Value::Bool(to_number(&left) > to_number(&right)),
        Op::Lt => Value::Bool(to_number(&left) < to_number(&right)),
        Op::Ge => Value::Bool(to_number(&left) >= to_number(&right)),
        Op::Le => Value::Bool(to_number(&left) <= to_number(&right)),
        Op::And => {
            if truthy(&left) {
                right
            } else {
                left
            }
        }
        Op::Or => {
            if truthy(&left) {
                left
            } else {
                right
            }
        }
    }
}

fn loose_eq(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Null, Value::Null) => true,
        (Value::Null, _) | (_, Value::Null) => false,
        (Value::Str(a), Value::Str(b)) => a == b,
        (Value::Bool(a), Value::Bool(b)) => a == b,
        (a, b) => to_number(a) == to_number(b),
    }
}

//! The Pratt `parseExpression` and JavaScript's number printing.

use super::tokens::Tok;

/// An expression tree (`parseExpression`).
#[derive(Clone, Debug, PartialEq)]
pub enum Ast {
    Str(String),
    Num(f64),
    Bool(bool),
    Null,
    Arr(Vec<Ast>),
    Obj(Vec<(String, Ast)>),
    Ref(String),
    StateRef(String),
    Assign(String, Box<Ast>),
    Comp(String, Vec<Ast>),
    Bin(Op, Box<Ast>, Box<Ast>),
    Not(Box<Ast>),
    Neg(Box<Ast>),
    Ternary(Box<Ast>, Box<Ast>, Box<Ast>),
    Member(Box<Ast>, String),
    Index(Box<Ast>, Box<Ast>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Eq,
    Ne,
    Gt,
    Lt,
    Ge,
    Le,
    And,
    Or,
}

const PREC_TERNARY: u8 = 1;
const PREC_OR: u8 = 2;
const PREC_AND: u8 = 3;
const PREC_EQ: u8 = 4;
const PREC_CMP: u8 = 5;
const PREC_ADD: u8 = 6;
const PREC_MUL: u8 = 7;
const PREC_UNARY: u8 = 8;
const PREC_MEMBER: u8 = 9;

/// Builtins that are functions, not components (`BUILTIN_NAMES`: the action names, `Each` and these).
const BUILTINS: &[&str] = &[
    "Count",
    "First",
    "Last",
    "Sum",
    "Avg",
    "Min",
    "Max",
    "Sort",
    "Filter",
    "Round",
    "Abs",
    "Floor",
    "Ceil",
    "Each",
    "Action",
    "Run",
    "ToAssistant",
    "OpenUrl",
    "Set",
    "Reset",
];

pub(super) fn is_builtin(name: &str) -> bool {
    BUILTINS.contains(&name)
}

/// Nesting beyond this reads as null: a model-written block is shallow, and recursion needs a bound.
const MAX_DEPTH: usize = 64;

struct ExprParser<'a> {
    tokens: &'a [Tok],
    pos: usize,
    depth: usize,
}

impl ExprParser<'_> {
    fn cur(&self) -> &Tok {
        self.tokens.get(self.pos).unwrap_or(&Tok::Eof)
    }

    fn eat(&mut self, token: &Tok) {
        if self.cur() == token {
            self.pos += 1;
        }
    }

    fn infix_prec(&self) -> u8 {
        match self.cur() {
            Tok::Question => PREC_TERNARY,
            Tok::Or => PREC_OR,
            Tok::And => PREC_AND,
            Tok::EqEq | Tok::NotEq => PREC_EQ,
            Tok::Gt | Tok::Lt | Tok::Ge | Tok::Le => PREC_CMP,
            Tok::Plus | Tok::Minus => PREC_ADD,
            Tok::Star | Tok::Slash | Tok::Percent => PREC_MUL,
            Tok::Dot | Tok::LBracket => PREC_MEMBER,
            _ => 0,
        }
    }

    fn expr(&mut self, min_prec: u8) -> Ast {
        if self.depth >= MAX_DEPTH {
            self.pos += 1;
            return Ast::Null;
        }
        self.depth += 1;
        let mut left = self.prefix();
        while self.infix_prec() > min_prec {
            left = self.infix(left);
        }
        self.depth -= 1;
        left
    }

    fn prefix(&mut self) -> Ast {
        let token = self.cur().clone();
        match token {
            Tok::Str(value) => {
                self.pos += 1;
                Ast::Str(value)
            }
            Tok::Num(value) => {
                self.pos += 1;
                Ast::Num(value)
            }
            Tok::True => {
                self.pos += 1;
                Ast::Bool(true)
            }
            Tok::False => {
                self.pos += 1;
                Ast::Bool(false)
            }
            Tok::Null => {
                self.pos += 1;
                Ast::Null
            }
            Tok::LBracket => self.array(),
            Tok::LBrace => self.object(),
            Tok::StateVar(name) => {
                self.pos += 1;
                if *self.cur() == Tok::Assign {
                    self.pos += 1;
                    let value = self.expr(0);
                    return Ast::Assign(name, Box::new(value));
                }
                Ast::StateRef(name)
            }
            Tok::Type(name) => {
                if self.tokens.get(self.pos + 1) == Some(&Tok::LParen) && (!is_builtin(&name) || name == "Action") {
                    return self.component();
                }
                self.pos += 1;
                Ast::Ref(name)
            }
            Tok::At(name) => {
                if self.tokens.get(self.pos + 1) == Some(&Tok::LParen) {
                    return self.component();
                }
                self.pos += 1;
                Ast::Ref(name)
            }
            Tok::Ident(name) => {
                self.pos += 1;
                Ast::Ref(name)
            }
            Tok::Not => {
                self.pos += 1;
                Ast::Not(Box::new(self.expr(PREC_UNARY)))
            }
            Tok::Minus => {
                self.pos += 1;
                Ast::Neg(Box::new(self.expr(PREC_UNARY)))
            }
            Tok::LParen => {
                self.pos += 1;
                let inner = self.expr(0);
                self.eat(&Tok::RParen);
                inner
            }
            _ => {
                self.pos += 1;
                Ast::Null
            }
        }
    }

    fn infix(&mut self, left: Ast) -> Ast {
        let token = self.cur().clone();
        let binary = |op: Op, prec: u8, this: &mut Self, left: Ast| {
            this.pos += 1;
            Ast::Bin(op, Box::new(left), Box::new(this.expr(prec)))
        };
        match token {
            Tok::Plus => binary(Op::Add, PREC_ADD, self, left),
            Tok::Minus => binary(Op::Sub, PREC_ADD, self, left),
            Tok::Star => binary(Op::Mul, PREC_MUL, self, left),
            Tok::Slash => binary(Op::Div, PREC_MUL, self, left),
            Tok::Percent => binary(Op::Rem, PREC_MUL, self, left),
            Tok::EqEq => binary(Op::Eq, PREC_EQ, self, left),
            Tok::NotEq => binary(Op::Ne, PREC_EQ, self, left),
            Tok::Gt => binary(Op::Gt, PREC_CMP, self, left),
            Tok::Lt => binary(Op::Lt, PREC_CMP, self, left),
            Tok::Ge => binary(Op::Ge, PREC_CMP, self, left),
            Tok::Le => binary(Op::Le, PREC_CMP, self, left),
            Tok::And => binary(Op::And, PREC_AND, self, left),
            Tok::Or => binary(Op::Or, PREC_OR, self, left),
            Tok::Question => {
                self.pos += 1;
                let then = self.expr(0);
                self.eat(&Tok::Colon);
                let otherwise = self.expr(0);
                Ast::Ternary(Box::new(left), Box::new(then), Box::new(otherwise))
            }
            Tok::Dot => {
                self.pos += 1;
                let field = match self.cur().clone() {
                    Tok::Ident(name) | Tok::Type(name) | Tok::Str(name) => name,
                    Tok::Num(value) => js_number(value),
                    Tok::StateVar(name) => name.trim_start_matches('$').to_string(),
                    _ => "?".to_string(),
                };
                self.pos += 1;
                Ast::Member(Box::new(left), field)
            }
            Tok::LBracket => {
                self.pos += 1;
                let index = self.expr(0);
                self.eat(&Tok::RBracket);
                Ast::Index(Box::new(left), Box::new(index))
            }
            _ => left,
        }
    }

    fn component(&mut self) -> Ast {
        let name = match self.cur().clone() {
            Tok::Type(name) | Tok::At(name) => name,
            _ => String::new(),
        };
        self.pos += 1;
        self.eat(&Tok::LParen);
        let mut args = Vec::new();
        while !matches!(self.cur(), Tok::RParen | Tok::Eof) {
            args.push(self.expr(0));
            if *self.cur() == Tok::Comma {
                self.pos += 1;
            }
        }
        self.eat(&Tok::RParen);
        Ast::Comp(name, args)
    }

    fn array(&mut self) -> Ast {
        self.pos += 1;
        let mut els = Vec::new();
        while !matches!(self.cur(), Tok::RBracket | Tok::Eof) {
            els.push(self.expr(0));
            if *self.cur() == Tok::Comma {
                self.pos += 1;
            }
        }
        self.eat(&Tok::RBracket);
        Ast::Arr(els)
    }

    fn object(&mut self) -> Ast {
        self.pos += 1;
        let mut entries = Vec::new();
        while !matches!(self.cur(), Tok::RBrace | Tok::Eof) {
            let key = match self.cur().clone() {
                Tok::Ident(name) | Tok::Type(name) | Tok::Str(name) => name,
                Tok::Num(value) => js_number(value),
                Tok::StateVar(name) => name.trim_start_matches('$').to_string(),
                _ => "?".to_string(),
            };
            self.pos += 1;
            self.eat(&Tok::Colon);
            entries.push((key, self.expr(0)));
            if *self.cur() == Tok::Comma {
                self.pos += 1;
            }
        }
        self.eat(&Tok::RBrace);
        Ast::Obj(entries)
    }
}

/// `parseExpression`: a statement's tokens to a tree.
pub fn parse_expression(tokens: &[Tok]) -> Ast {
    ExprParser { tokens, pos: 0, depth: 0 }.expr(0)
}

/// JavaScript's `String(number)` for the values a block holds: integers without a point, else the shortest form.
pub fn js_number(value: f64) -> String {
    if value.is_nan() {
        "NaN".into()
    } else if value.is_infinite() {
        if value > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else if value == 0.0 {
        "0".into()
    } else if value.fract() == 0.0 && value.abs() < 1e21 {
        format!("{value:.0}")
    } else {
        format!("{value}")
    }
}


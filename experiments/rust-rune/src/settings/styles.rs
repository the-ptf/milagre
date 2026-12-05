//! The text styles Settings repeats, as methods on any El: size and weight in the name, then the ink it draws in.

use rune::El;

use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};

pub trait Styled {
    /// 13 semibold in `ink`.
    fn strong13(self, look: Look) -> El;
    /// 13 medium in `ink`, a row's title.
    fn medium13(self, look: Look) -> El;
    /// 13 regular in `ink`.
    fn regular13(self, look: Look) -> El;
    /// 13 regular in `ink2`.
    fn body13(self, look: Look) -> El;
    /// 13 regular in `ink3`.
    fn quiet13(self, look: Look) -> El;
    /// 12 regular in `ink2`.
    fn body12(self, look: Look) -> El;
    /// 12 regular in `ink3`, a row's description.
    fn hint12(self, look: Look) -> El;
    /// 12 in `ink3`.
    fn meta12(self, look: Look) -> El;
    /// 11 regular in `ink3`.
    fn hint11(self, look: Look) -> El;
    /// 12 in `red_ink`.
    fn error12(self, look: Look) -> El;
}

impl Styled for El {
    fn strong13(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_13, SEMIBOLD))).color(look.t.ink)
    }

    fn medium13(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink)
    }

    fn regular13(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink)
    }

    fn body13(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink2)
    }

    fn quiet13(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink3)
    }

    fn body12(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink2)
    }

    fn hint12(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3)
    }

    fn meta12(self, look: Look) -> El {
        self.font(look.ui(TEXT_12)).color(look.t.ink3)
    }

    fn hint11(self, look: Look) -> El {
        self.font(look.ui(weight(TEXT_11, REGULAR))).color(look.t.ink3)
    }

    fn error12(self, look: Look) -> El {
        self.font(look.ui(TEXT_12)).color(look.t.red_ink)
    }
}

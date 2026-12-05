#import <UIKit/UIKit.h>

typedef void (^MilagreReturnHandler)(void);

/** Return on a hardware keyboard calls `handler` instead of adding a line; Shift+Return and composing text keep UIKit's. */
BOOL MilagreAttachReturn(UIView *view, MilagreReturnHandler handler);
void MilagreDetachReturn(UIView *view);

/** Menu commands belong to the focused input outside composition; windows offer the other shortcuts. */
void MilagreSetShortcuts(NSArray<UIKeyCommand *> *commands);
FOUNDATION_EXPORT NSNotificationName const MilagreShortcutNotification;

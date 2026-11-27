# kiosk ユーザーの ~/.bash_profile。tty1 に自動ログインしたときだけ Sway を起動する。
# SSH や tty2 からのログインでは何もしない。Sway が終了するとログアウトし、getty がまた自動ログインする
[ -f "$HOME/.profile" ] && . "$HOME/.profile"

if [ -z "${WAYLAND_DISPLAY:-}" ] && [ "$(tty)" = "/dev/tty1" ]; then
  mkdir -p "$HOME/.local/state/acs"
  exec sway --config /etc/acs/sway.config >>"$HOME/.local/state/acs/sway.log" 2>&1
fi

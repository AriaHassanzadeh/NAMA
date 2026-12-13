"""Configure ignored local Gmail SMTP settings after a verified login; never send mail."""
import argparse
import getpass
import os
import re
import smtplib
import ssl
import stat
import sys
import tempfile
import warnings
from email.utils import parseaddr
from pathlib import Path


ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
SMTP_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
EMAIL_KEYS = {
    "EMAIL_BACKEND", "EMAIL_HOST", "EMAIL_PORT", "EMAIL_HOST_USER",
    "EMAIL_HOST_PASSWORD", "EMAIL_USE_TLS", "EMAIL_USE_SSL", "DEFAULT_FROM_EMAIL",
}
ASSIGNMENT = re.compile(r"([ \t]*(?:export[ \t]+)?)([A-Za-z_][A-Za-z0-9_]*)([ \t]*=[ \t]*)([^\r\n]*)(\r\n|\n|\r)?\Z")
ADDRESS = re.compile(r"[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}\Z")


class GmailSetupError(Exception):
    """Only fixed, non-sensitive messages may be used here."""


def load_env(path):
    if not path.is_file() or path.is_symlink():
        raise GmailSetupError("A regular .env file is required. Run python scripts/setup_env.py first.")
    try:
        return path.read_bytes()
    except OSError:
        raise GmailSetupError("The local .env file could not be read.") from None


def env_lines(content):
    try:
        return content.decode("utf-8-sig").splitlines(keepends=True)
    except UnicodeError:
        raise GmailSetupError("The local .env file must use UTF-8 encoding.") from None


def value_and_comment(raw):
    quote = None
    escaped = False
    for index, character in enumerate(raw):
        if escaped:
            escaped = False
        elif character == "\\" and quote == '"':
            escaped = True
        elif quote:
            if character == quote:
                quote = None
        elif character in "\"'":
            quote = character
        elif character == "#" and (index == 0 or raw[index - 1] in " \t"):
            start = index
            while start and raw[start - 1] in " \t":
                start -= 1
            return raw[:start].strip(), raw[start:]
    if quote:
        raise GmailSetupError("Gmail fields must use single-line values with balanced quotes.")
    return raw.strip(), ""


def stored_values(content, keys=EMAIL_KEYS):
    values = {}
    for line in env_lines(content):
        match = ASSIGNMENT.fullmatch(line)
        if match and match[2] in keys:
            value, _ = value_and_comment(match[4])
            if value[:1] in ("'", '"'):
                if len(value) < 2 or value[-1] != value[0]:
                    raise GmailSetupError("Gmail fields contain unsupported quoting.")
                value = value[1:-1]
            values[match[2]] = value
    return values


def credentials(email, app_password):
    email = email.strip().lower()
    app_password = app_password.replace(" ", "")
    if not ADDRESS.fullmatch(email):
        raise GmailSetupError("Enter a valid Gmail or Google Workspace email address.")
    if not re.fullmatch(r"[A-Za-z]{16}", app_password):
        raise GmailSetupError("Use a 16-letter Google App Password; display spaces are allowed.")
    return email, app_password


def verify_login(email, app_password, *, smtp_factory=None):
    email, app_password = credentials(email, app_password)
    try:
        with (smtp_factory or smtplib.SMTP)("smtp.gmail.com", 587, timeout=10) as smtp:
            if smtp.ehlo()[0] != 250:
                raise smtplib.SMTPException()
            smtp.starttls(context=ssl.create_default_context())
            if smtp.ehlo()[0] != 250:
                raise smtplib.SMTPException()
            smtp.login(email, app_password)
    except smtplib.SMTPAuthenticationError:
        raise GmailSetupError("Gmail authentication failed. Check 2-Step Verification and the Google App Password.") from None
    except (smtplib.SMTPException, OSError):
        raise GmailSetupError("A secure Gmail SMTP login could not be completed. Check connectivity and try again.") from None


def gmail_settings(email, app_password):
    return {
        "EMAIL_BACKEND": SMTP_BACKEND, "EMAIL_HOST": "smtp.gmail.com", "EMAIL_PORT": "587",
        "EMAIL_HOST_USER": email, "EMAIL_HOST_PASSWORD": app_password,
        "EMAIL_USE_TLS": "true", "EMAIL_USE_SSL": "false",
        "DEFAULT_FROM_EMAIL": f"NAMA Analyze <{email}>",
    }


def updated_env(content, settings):
    lines = env_lines(content)
    newline = next(("\r\n" if line.endswith("\r\n") else "\n" for line in lines if line.endswith("\n")), "\n")
    output = []
    seen = set()
    for line in lines:
        match = ASSIGNMENT.fullmatch(line)
        if match and match[2] in settings:
            _, comment = value_and_comment(match[4])
            if comment and comment[0] == "#":
                comment = " " + comment
            line = match[1] + match[2] + match[3] + settings[match[2]] + comment + (match[5] or "")
            seen.add(match[2])
        output.append(line)
    missing = [key for key in settings if key not in seen]
    if missing and output and not output[-1].endswith(("\n", "\r")):
        output.append(newline)
    output.extend(f"{key}={settings[key]}{newline}" for key in missing)
    bom = b"\xef\xbb\xbf" if content.startswith(b"\xef\xbb\xbf") else b""
    return bom + "".join(output).encode("utf-8")


def configure_gmail(path, email, app_password, *, smtp_factory=None):
    original = load_env(path)
    email, app_password = credentials(email, app_password)
    updated = updated_env(original, gmail_settings(email, app_password))
    verify_login(email, app_password, smtp_factory=smtp_factory)
    temporary = None
    try:
        if load_env(path) != original:
            raise GmailSetupError("The .env file changed during the check. Run this helper again.")
        mode = stat.S_IMODE(path.stat().st_mode)
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".env.gmail-", suffix=".tmp", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(updated)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    except OSError:
        raise GmailSetupError("Gmail login succeeded, but .env could not be updated. Run the helper again.") from None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def check_gmail(path, *, smtp_factory=None):
    values = stored_values(load_env(path))
    email, app_password = credentials(values.get("EMAIL_HOST_USER", ""), values.get("EMAIL_HOST_PASSWORD", ""))
    required = gmail_settings(email, app_password)
    for key in ("EMAIL_BACKEND", "EMAIL_HOST", "EMAIL_PORT", "EMAIL_USE_TLS", "EMAIL_USE_SSL"):
        if values.get(key) != required[key]:
            raise GmailSetupError("Gmail SMTP settings are incomplete or not enabled. Run this helper interactively first.")
    sender = values.get("DEFAULT_FROM_EMAIL", "")
    if "\r" in sender or "\n" in sender or parseaddr(sender)[1].lower() != email:
        raise GmailSetupError("The configured sender must match the Gmail account. Run this helper interactively.")
    verify_login(email, app_password, smtp_factory=smtp_factory)


class SafeArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise GmailSetupError("Invalid arguments. Use --help. App Passwords are accepted only at the hidden prompt.")


def main(argv=None):
    parser = SafeArgumentParser(description=__doc__)
    parser.add_argument("--email", metavar="ADDRESS", help="Gmail address; otherwise prompt, using the saved address as default.")
    parser.add_argument("--check", action="store_true", help="Check stored Gmail SMTP settings and login without writing or sending email.")
    try:
        args = parser.parse_args(argv)
        if args.check:
            if args.email is not None:
                raise GmailSetupError("Use --check without --email; the stored account is checked.")
            check_gmail(ENV_PATH)
            print("Stored Gmail SMTP settings and secure login passed. No email was sent; no files changed.")
        else:
            saved = stored_values(load_env(ENV_PATH), {"EMAIL_HOST_USER"}).get("EMAIL_HOST_USER", "")
            if not sys.stdin.isatty():
                raise GmailSetupError("Run this helper in your own interactive terminal so the App Password stays hidden.")
            email = args.email if args.email is not None else input("Gmail address (Enter uses the saved address): ").strip() or saved
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                app_password = getpass.getpass("Google App Password (hidden): ")
            configure_gmail(ENV_PATH, email, app_password)
            print("Gmail login passed and only email settings in .env were updated. No email was sent.")
            print("Recreate the backend container to apply the settings, then request verification again.")
        return 0
    except (KeyboardInterrupt, EOFError):
        print("Cancelled. No email was sent.", file=sys.stderr)
    except getpass.GetPassWarning:
        print("A terminal that can hide the App Password is required.", file=sys.stderr)
    except GmailSetupError as error:
        print(str(error), file=sys.stderr)
    except (OSError, ValueError):
        print("The local Gmail setup could not be completed. No email was sent.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

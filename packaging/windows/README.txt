Neverdark Gateway 0.1.0 — installed application
================================================

Start the gateway from the Start menu ("Neverdark Gateway") or the desktop
shortcut. A console window opens, the gateway starts, and your browser opens at
the gateway address (http://127.0.0.1:8787 unless that port is taken).

Keep the console window open while you use the gateway. Closing it stops the
gateway; starting it again reuses your existing data.

First run
---------
The administrator account is not seeded. On first launch the interface asks you
to create it, and that account owns the installation from then on.

Your data
---------
Database, encryption master key and settings live in:

    %APPDATA%\Neverdark Gateway\data

They survive upgrades, restarts and uninstallation. The uninstaller asks before
deleting them and keeps them by default.

Ports
-----
The gateway binds to 127.0.0.1 only, so it is reachable from this computer and
not from your network. If 8787 is busy the launcher uses the next free port
between 8787 and 8797 and prints the address it chose.

Provider credentials
--------------------
Add a provider in the app (Providers) with its API key and base URL. Keys are
encrypted with the master key stored next to your database and are never shown
again after saving. Nothing is preconfigured: a fresh installation has no
provider, no model and no price, and the app says so instead of inventing data.

Uninstalling
------------
"Uninstall Neverdark Gateway" in the Start menu removes the program files,
shortcuts and registry entries. Your data is kept unless you answer Yes when
asked.

Verifying the build
-------------------
SHA-256 checksums and the source commit for this build are in the repository's
HANDOVER.md.

Neverdark Gateway __VERSION__ — installed desktop application
============================================================

Start Neverdark Gateway from the Start menu ("Neverdark Gateway") or from the
desktop shortcut. The application opens in its own window; the gateway behind it
starts automatically and stops when you close the window. There is no console
window to keep open and nothing opens in your browser.

Upgrading from 0.2.2 or earlier (one manual step)
-------------------------------------------------
The update signing key was replaced in 0.2.3, so an older installation cannot
update itself to this version. Close the application, copy the folder
%APPDATA%\Neverdark Gateway somewhere safe, then run this installer. Install over
the existing copy and do not uninstall first. The installer replaces the program
files only; your account, providers, keys, routes, settings and history stay.

First run
---------
The administrator account is not seeded. On first launch the interface asks you
to create it, and that account owns the installation from then on.

Your data
---------
Database, encryption master key, settings and request history live in:

    %APPDATA%\Neverdark Gateway\data

They survive restarts, upgrades and uninstallation. The uninstaller asks before
deleting them and keeps them by default.

Ports
-----
The gateway binds to 127.0.0.1 only, so it is reachable from this computer and
not from your network. It uses the first free port between 8787 and 8797. If all
of them are taken, the application says so instead of starting half way.

Logs
-----
If the gateway ever fails to start, the application says why and offers to open
its log folder:

    %APPDATA%\Neverdark Gateway\logs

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

Local administrator password recovery
Close Neverdark Gateway. Open PowerShell in this installation directory as
the Windows user who set up the gateway. Run this without extra arguments:

  & ".\resources\payload\node.exe" ".\resources\payload\app\server\recover.mjs"

Enter the new password twice in the masked prompt. This signs out all
sessions. It cannot create an account or restore a missing database.

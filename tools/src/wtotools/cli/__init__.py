"""Build and verify local game copies.

Run `wtotools <command> --help` for command-specific options.
"""
from __future__ import annotations

import argparse

from . import exe_commands, gui_commands, log_commands


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wtotools",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    commands = parser.add_subparsers(dest="command", required=True)
    for group in (exe_commands, gui_commands, log_commands):
        group.register(commands)
    args = parser.parse_args(argv)
    return args.handler(args)

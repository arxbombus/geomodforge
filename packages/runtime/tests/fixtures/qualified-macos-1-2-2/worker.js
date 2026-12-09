"use strict";
if (geo.geomodforgeTreasury) {
  geo.command("geomodforge_treasury_read", { rules: false }, (args) => geo.geomodforgeTreasury.read(args));
  geo.command("geomodforge_treasury_credit", { rules: true }, (args) => geo.geomodforgeTreasury.credit(args));
}

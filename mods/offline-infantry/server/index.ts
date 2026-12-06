import type { WtoServerModContext } from '@wto/mods';

export function setup(ctx: WtoServerModContext): void {
  const { battle } = ctx.hooks;
  if (typeof battle.registerInfantryEvent !== 'function') {
    throw new Error('Offline Infantry requires the accompanying WTOffline server runtime.');
  }
  battle.registerInfantryEvent({
    gameModeId: 80001,
    name: 'wto_offline_infantry_kivu',
    locName: 'wto/offlineInfantry/kivu',
    missionCategory: 'infdom',
    missionName: 'kivu_infdom',
    unitsByCountry: {
      country_ussr: 'ak_12',
      country_usa: 'm4a1',
    },
  });
  battle.registerInfantryEvent({
    gameModeId: 80002,
    name: 'wto_offline_infantry_kivu_combined',
    locName: 'wto/offlineInfantry/kivuCombined',
    missionCategory: 'infdom',
    missionName: 'wto_kivu_combined_infdom',
    fillMissionSlots: true,
    unitsByCountry: { country_ussr: 'ak_12', country_usa: 'm4a1' },
    supportUnitsByCountry: {
      country_ussr: [
        'ak_74m', 'pp_19_bizon', 'rpk_74m', 'kord_6p67', 'ak_15', 'svd_m', 'sv_98',
        'ussr_t_90m_2020', 'ussr_zprk_2s6', 'mi_28n', 'su_25', 'ussr_pr_123bis', 'ussr_destroyer_7y',
      ],
      country_usa: [
        'm16a4', 'fn_scar', 'm249_para', 'mac_11', 'sig_xm5', 'm110a1_sdmr', 'm24',
        'us_m1a2_sep2_abrams', 'us_lav_ad', 'ah_64a', 'f_16a_block_10', 'us_elco_77ft_pt20', 'us_destroyer_fletcher',
      ],
    },
  });
  battle.registerInfantryEvent({
    gameModeId: 80003,
    name: 'wto_offline_infantry_almassa',
    locName: 'wto/offlineInfantry/alMassa',
    missionCategory: 'infdom',
    missionName: 'wto_almassa_infdom',
    fillMissionSlots: true,
    unitsByCountry: { country_ussr: 'ak_12', country_usa: 'm4a1' },
    botUnitsByCountry: {
      country_ussr: ['ak_12', 'ak_74m', 'ak_15'],
      country_usa: ['m4a1', 'm16a4', 'sig_xm5'],
    },
    supportUnitsByCountry: {
      country_ussr: ['ak_74m', 'ak_15', 'svd_m', 'ussr_t_90m_2020', 'ussr_zprk_2s6', 'mi_28n', 'su_25'],
      country_usa: ['m16a4', 'sig_xm5', 'm110a1_sdmr', 'us_m1a2_sep2_abrams', 'us_lav_ad', 'ah_64a', 'f_16a_block_10'],
    },
  });
  battle.registerInfantryEvent({
    gameModeId: 80004,
    name: 'wto_offline_infantry_granitograd',
    locName: 'wto/offlineInfantry/granitograd',
    missionCategory: 'infdom',
    missionName: 'wto_granitograd_infdom',
    fillMissionSlots: true,
    unitsByCountry: { country_ussr: 'ussr_svt_40', country_usa: 'us_m1_garand' },
    botUnitsByCountry: {
      country_ussr: ['ussr_svt_40', 'ussr_pps_43', 'ussr_rd_44'],
      country_usa: ['us_m1_garand', 'us_m3a1_smg', 'us_m1918a2_browning_lmg'],
    },
    supportUnitsByCountry: {
      country_ussr: ['ussr_pps_43', 'ussr_rd_44', 'ussr_mosin_m91', 'ussr_t_34_1942', 'yak-9t'],
      country_usa: ['us_m3a1_smg', 'us_m1918a2_browning_lmg', 'us_m1903a4_springfield', 'us_m4a1_1942_sherman', 'p-40e'],
    },
  });
}

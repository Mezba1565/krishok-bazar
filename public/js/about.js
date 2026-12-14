import { api, header, taka, num, $, page } from './common.js';

export default page(async () => {
  await header('about');
  const s = await api('/settings');
  $('#formula').textContent =
    `ক্রেতার দাম = কৃষকের দাম + পরিবহন ও প্যাকিং (${taka(s.logisticsPerKg)}/কেজি) + প্ল্যাটফর্ম ফি (কৃষকের দামের ${num(s.platformFeePct)}%)। ` +
    `উদাহরণ: কৃষক ৪০ টাকা চাইলে ক্রেতা দেবেন ${taka(40 + s.logisticsPerKg + Math.round(40 * s.platformFeePct) / 100)}।`;
});

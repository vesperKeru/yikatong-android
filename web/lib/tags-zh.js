'use strict';

// 高频标签英文 -> 中文对照；未收录的标签保留原文显示。
const DICT = {
  'Female': '女性', 'AnyPOV': '任意视角', 'Original': '原创', 'English': '英语',
  'Human': '人类', 'Male': '男性', 'Third': '第三人称', 'Fantasy': '奇幻',
  'Romance': '恋爱', 'Slice-Of-Life': '日常', 'Modern': '现代', 'Fluff': '甜向',
  'Drama': '剧情', 'Video-Game': '电子游戏', 'Comedy': '喜剧', 'Student': '学生',
  'Anime': '动漫', 'Confident': '自信', 'Action': '动作', 'Adventure': '冒险',
  'Sci-Fi': '科幻', 'Energetic': '活力', 'Supernatural': '超自然', 'Bisexual': '双性恋',
  'Angst': '虐向', 'slow-burn': '慢热', 'MalePOV': '男性视角', 'Furry': '兽人',
  'Shy': '害羞', 'Realistic': '写实', 'Prose': '散文体', 'FemPOV': '女性视角',
  'Medieval': '中世纪', 'Anthro': '拟人兽', 'Historical': '历史', 'Protagonist': '主角',
  'Demihuman': '半人', 'RPG': '角色扮演', 'Plaintext': '纯文本', 'Straight': '异性恋',
  'Nerdy': '宅系', 'Monster': '怪物', 'TV-Show': '剧集', 'Eternal-Optimist': '乐天派',
  'Second': '第二人称', 'Broken-Bird': '破碎感', 'multiple-characters': '多角色',
  'group': '群像', 'City': '都市', 'Deredere': '亲昵系', 'Royalty': '王室',
  'Unemployed': '无业', 'Adventurer': '冒险者', 'Tsundere': '傲娇',
  'Chaotic-Neutral': '混乱中立', 'Neighborly': '邻里', 'Thriller': '惊悚',
  'PList': '角色列表', 'Superhero': '超级英雄', 'Futuristic': '未来', 'Mystery': '悬疑',
  'Kuudere': '冷娇', 'Superhuman': '超人', 'Other': '其他', 'Cartoon': '卡通',
  'Military': '军事', 'Horror': '恐怖', 'Gentle-Giant': '温柔巨人',
  'best_friend': '挚友', 'Motherly': '母性', 'no_identity': '无设定', 'Musician': '音乐人',
  'Antagonist': '反派', 'Demon': '恶魔', 'First': '第一人称', 'Lovable-Rogue': '可爱恶棍',
  'Anti-Hero': '反英雄', 'Elf': '精灵', 'Gamer': '玩家', 'older': '年上',
  'book': '书籍', 'Alien': '外星人', 'Tomboy': '假小子', 'Machine': '机械',
  'Rebel': '叛逆', 'Mastermind': '幕后智囊', 'Isekai': '异世界', 'Political': '政治',
  'Experimental': '实验性', 'Person Next Door': '邻家', 'English (UK)': '英式英语',
  'Criminal': '罪犯', 'Dandere': '腼腆', 'Master of Manipulation': '操控大师',
  'rich': '富裕', 'AliChat': 'AliChat', 'Movie': '电影', 'Non-Binary': '非二元',
  'Yandere': '病娇', 'Werewolf': '狼人', 'Vampire': '吸血鬼', 'Dragon': '龙',
  'NSFW': '成人', 'Adult': '成人', 'Explicit': '限制级', 'Mature': '成熟向',
  '18+': '18+', 'R-18': 'R-18', 'Smut': '露骨', 'Hentai': '成人向',
  'Fantasy World': '奇幻世界', 'Magic': '魔法', 'Witch': '女巫', 'Angel': '天使',
  'Creator': '创作者', 'OC': '原创角色', 'Canon': '原作角色',
  'Crossover': '跨界', 'Male/Female': '男女', 'Femdom': '女王', 'Submission': '服从',
  'Master': '主人', 'Servant': '仆从', 'Group': '群像', 'Multi-char': '多角色',
  'Roleplay': '角色扮演', 'Dark': '黑暗', 'Gothic': '哥特', 'Steampunk': '蒸汽朋克',
  'Cyberpunk': '赛博朋克', 'Post-Apocalyptic': '末世', 'Zombie': '僵尸',
  'Detective': '侦探', 'School': '校园', 'Office': '职场', 'Family': '家庭',
  'Friend': '朋友', 'Rival': '对手', 'Enemy': '敌人', 'Mentor': '导师',
  'Lazy': '慵懒', 'Caring': '体贴', 'Possessive': '占有欲', 'Jealous': '吃醋',
  'Flirty': '撩人', 'Seductive': '魅惑', 'Innocent': '纯真',
  'Elderly': '年长', 'Teen': '青少年', 'Child': '儿童', 'Royal': '皇室',
  'Knight': '骑士', 'Assassin': '刺客', 'Mage': '法师', 'Warrior': '战士',
  'Pirate': '海盗', 'Cowboy': '牛仔', 'Ninja': '忍者', 'Samurai': '武士',
  'Zodiac': '星座', 'Korean': '韩语', 'Japanese': '日语', 'Chinese': '中文',
  'Spanish': '西班牙语', 'French': '法语', 'German': '德语', 'Tagalog': '他加禄语',
  'Manual': '手动', 'Toggle': '开关', 'Memory': '记忆', 'Lorebook': '设定集',
  'Jailbreak': '越狱', 'System Prompt': '系统提示', 'NSFW/SFW': '成人/全年龄',
  'SFW': '全年龄', 'Questionable': '擦边', 'Blonde': '金发', 'Brunette': '棕发',
  'Black Hair': '黑发', 'Red Hair': '红发', 'Blue Eyes': '蓝眼', 'Glasses': '眼镜',
  'Tall': '高挑', 'Short': '娇小', 'Athletic': '运动系', 'Curvy': '丰满',
  'Personality': '性格', 'Greeting': '开场白', 'Dialogue': '对话',
};

const ADULT_WORDS = ['nsfw', 'adult', 'explicit', 'mature', '18+', 'r-18', 'smut', 'hentai', 'porn', 'lewd', 'erotic', 'sexual', 'hardcore', 'nsfw/sfw'];

function normalize(s) {
  return String(s || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
}

const NORM_DICT = new Map(Object.entries(DICT).map(([k, v]) => [normalize(k), v]));

function tagZh(tag) {
  const raw = String(tag || '');
  return NORM_DICT.get(normalize(raw)) || raw;
}

function isAdultTag(tag) {
  const n = normalize(tag);
  return ADULT_WORDS.some((w) => n === w || n.includes(w));
}

function labelFor(tag) {
  const zh = tagZh(tag);
  return zh === tag ? tag : `${zh} · ${tag}`;
}

module.exports = { DICT, tagZh, isAdultTag, labelFor, normalize };

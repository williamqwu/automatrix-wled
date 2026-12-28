// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Words to draw, for when the page is asked to give one. Written for a 16×16 panel: things with an
// outline or a colour that is recognised at once, in three or four colours, without letters or digits.
// The words are English; Chinese comes from the dictionary below, like every other text. Pure.
const Words = (() => {
  const L = {
    // one shape, one or two colours
    easy: ['sun', 'moon', 'star', 'heart', 'tree', 'house', 'fish', 'umbrella', 'snake', 'key', 'flag', 'rainbow', 'watermelon', 'candle',
      'lightning', 'mushroom', 'apple', 'banana', 'carrot', 'cherry', 'egg', 'cloud', 'flower', 'leaf', 'ball', 'balloon', 'boat', 'bottle',
      'cup', 'door', 'window', 'ladder', 'arrow', 'ring', 'diamond', 'crown', 'hat', 'sock', 'shoe', 'glasses', 'book', 'pencil', 'envelope',
      'bell', 'clock', 'lamp', 'bed', 'chair', 'table', 'fork', 'spoon', 'knife', 'bowl', 'cake', 'pizza', 'ice cream', 'lollipop', 'donut',
      'cheese', 'bread', 'lemon', 'grapes', 'strawberry', 'pear', 'corn', 'tomato', 'pumpkin', 'cat', 'dog', 'bird', 'duck', 'rabbit', 'mouse',
      'pig', 'bee', 'butterfly', 'snail', 'turtle', 'spider', 'ghost', 'robot', 'snowflake', 'raindrop', 'fire', 'mountain', 'wave', 'eye',
      'hand', 'foot', 'tooth', 'bone', 'smile', 'tent', 'kite', 'anchor', 'magnet', 'battery', 'plug', 'drum', 'dice'],
    // several parts, or a matter of proportion
    medium: ['snowman', 'rocket', 'guitar', 'giraffe', 'hourglass', 'lighthouse', 'cactus', 'octopus', 'hot air balloon', 'traffic light',
      'elephant', 'penguin', 'crab', 'whale', 'shark', 'frog', 'owl', 'bat', 'dinosaur', 'dragon', 'unicorn', 'horse', 'cow', 'sheep',
      'monkey', 'panda', 'fox', 'lion', 'crocodile', 'jellyfish', 'starfish', 'seahorse', 'ladybird', 'scorpion', 'castle', 'bridge',
      'windmill', 'igloo', 'pyramid', 'train', 'car', 'bus', 'bicycle', 'aeroplane', 'helicopter', 'submarine', 'sailing boat', 'truck',
      'tractor', 'skateboard', 'flying saucer', 'satellite', 'telescope', 'camera', 'television', 'telephone', 'headphones', 'microphone',
      'piano', 'trumpet', 'violin', 'scissors', 'hammer', 'saw', 'spanner', 'axe', 'shovel', 'broom', 'bucket', 'watering can', 'paintbrush',
      'toothbrush', 'comb', 'backpack', 'suitcase', 'gift', 'pine tree', 'scarecrow', 'campfire', 'volcano', 'island', 'waterfall',
      'tornado', 'comet', 'planet', 'sunrise', 'palm tree', 'sunflower', 'pineapple', 'hamburger', 'hot dog', 'chips', 'sushi', 'noodles',
      'popcorn', 'teapot', 'wine glass', 'medal', 'trophy', 'compass', 'thermometer', 'sword', 'bow and arrow', 'treasure chest', 'mermaid',
      'angel'],
    // actions and things without a shape; a drawing that misses is half the fun
    hard: ['fishing', 'earthquake', 'echo', 'traffic jam', 'Monday', 'insomnia', 'hiccups', 'sneeze', 'yawn', 'dizzy', 'jealous', 'homesick',
      'hungry', 'thirsty', 'sleepwalking', 'daydream', 'deadline', 'overtime', 'weekend', 'holiday', 'wedding', 'graduation', 'goodbye',
      'surprise', 'secret', 'silence', 'gravity', 'magic', 'luck', 'speed', 'wind', 'shadow', 'reflection', 'nightmare', 'memory', 'password',
      'low battery', 'selfie', 'queue', 'diet', 'hangover', 'sunburn', 'snoring', 'tickle', 'hide and seek', 'tug of war', 'karaoke',
      'moving house', 'haircut', 'stuck in a lift'],
    // something that moves, for a flipbook of two to four pictures
    move: ['jumping', 'blinking', 'raining', 'heartbeat', 'waving', 'running', 'walking', 'flying bird', 'swimming fish', 'dancing', 'clapping',
      'winking', 'nodding', 'bouncing ball', 'spinning top', 'growing flower', 'melting ice', 'explosion', 'opening door', 'rising sun',
      'wagging tail', 'chewing', 'kicking a ball', 'swing', 'climbing stairs', 'diving', 'snowing', 'flashing light', 'breathing',
      'ticking clock', 'flickering candle', 'traffic light changing', 'pouring water', 'hatching egg', 'opening umbrella', 'rocket launch',
      'shooting star', 'falling leaf', 'skipping rope', 'weightlifting', 'sneezing', 'laughing', 'crying', 'dozing off', 'waking up',
      'hammering', 'sawing', 'catching a fish', 'popping balloon', 'blowing bubbles', 'see-saw'],
    // for light charades: shown with an effect of the panel, not drawn. Things first, then what has no shape at all.
    light: ['campfire', 'fireworks', 'rain', 'northern lights', 'volcano', 'waterfall', 'galaxy', 'black hole', 'digital rain', 'ripples',
      'lava lamp', 'swarm of bees', 'whirlpool', 'ball pit', 'sunshine', 'soap bubbles', 'plasma ball', 'spaceships', 'meteor strike',
      'eyes in the dark', 'DNA', 'octopus', 'rainbow', 'sunrise', 'sunset', 'thunderstorm', 'storm at sea', 'deep sea', 'forest', 'desert',
      'outer space', 'neon sign', 'stage lights', 'police car', 'disco', 'hot pot', 'candlelight dinner', 'rush hour', 'spring', 'summer',
      'autumn', 'winter', 'cold', 'heat', 'calm', 'anger', 'joy', 'fear', 'love', 'boredom', 'hurry', 'jealousy', 'laughter', 'a headache',
      'a dream', 'a party', 'a lullaby', 'falling asleep', 'Monday morning', 'first day of school', 'the internet', 'magic',
      'the end of the world'],
  };
  // Effects that may suit a word of light charades, by the names the firmware gives them. They were
  // matched by name. [untested: what each of them looks like on a panel]
  const FX = { 'campfire': 'PS Fire,Firenoise', 'fireworks': 'PS Fireworks,Fireworks', 'rain': 'Rain', 'northern lights': 'Polar Lights', 'volcano': 'PS Volcano',
    'waterfall': 'PS Waterfall', 'galaxy': 'PS Galaxy', 'black hole': 'Black Hole', 'digital rain': 'Matrix', 'ripples': 'Ripple', 'lava lamp': 'Metaballs,Blobs',
    'swarm of bees': 'Crazy Bees', 'whirlpool': 'PS Vortex,Squared Swirl', 'ball pit': 'PS Ballpit', 'sunshine': 'Sun Radiation', 'soap bubbles': 'Soap',
    'plasma ball': 'Plasma Ball', 'spaceships': 'Spaceships', 'meteor strike': 'PS Impact', 'eyes in the dark': 'Halloween Eyes', 'DNA': 'DNA,DNA Spiral',
    'octopus': 'Octopus' };
  const LEVELS = ['easy', 'medium', 'hard', 'all', 'mine'];
  // The lines of a text as words: what somebody pasted, one word per line.
  const lines = text => String(text || '').split('\n').map(s => s.trim().slice(0, 40)).filter(Boolean);
  const pool = (level, mine) => level == 'mine' && mine[0] ? mine : level == 'all' ? [...L.easy, ...L.medium, ...L.hard, ...mine] : L[level] || L.easy;
  // A word of that level that is not in `used`; when all of them were used, any of them.
  function pick(level, mine, used, rnd = Math.random) {
    const all = pool(level, mine), free = all.filter(w => !used.includes(w)), from = free[0] ? free : all;
    return from[Math.floor(rnd() * from.length)];
  }
  // The words of a level in an order that a passcode fixes: phones that were given the same passcode and
  // the same level go through the same words, without talking to each other.
  function series(level, mine, code) {
    const a = pool(level, mine).slice();
    let s = code | 0;
    const rnd = () => {
      s = s + 0x6D2B79F5 | 0;
      let v = Math.imul(s ^ s >>> 15, 1 | s);
      v = v + Math.imul(v ^ v >>> 7, 61 | v) ^ v;
      return ((v ^ v >>> 14) >>> 0) / 4294967296;
    };
    for (let i = a.length - 1; i > 0; i--) { const j = rnd() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  return { L, FX, LEVELS, lines, pool, pick, series };
})();
I18N.add({
  'sun': '太阳', 'moon': '月亮', 'star': '星星', 'heart': '心', 'tree': '树', 'house': '房子', 'fish': '鱼', 'umbrella': '伞', 'snake': '蛇', 'key': '钥匙',
  'flag': '旗子', 'rainbow': '彩虹', 'watermelon': '西瓜', 'candle': '蜡烛', 'lightning': '闪电', 'mushroom': '蘑菇', 'apple': '苹果', 'banana': '香蕉',
  'carrot': '胡萝卜', 'cherry': '樱桃', 'egg': '鸡蛋', 'cloud': '云', 'flower': '花', 'leaf': '叶子', 'ball': '球', 'balloon': '气球', 'boat': '小船',
  'bottle': '瓶子', 'cup': '杯子', 'door': '门', 'window': '窗户', 'ladder': '梯子', 'arrow': '箭头', 'ring': '戒指', 'diamond': '钻石', 'crown': '王冠',
  'hat': '帽子', 'sock': '袜子', 'shoe': '鞋', 'glasses': '眼镜', 'book': '书', 'pencil': '铅笔', 'envelope': '信封', 'bell': '铃铛', 'clock': '钟',
  'lamp': '台灯', 'bed': '床', 'chair': '椅子', 'table': '桌子', 'fork': '叉子', 'spoon': '勺子', 'knife': '刀', 'bowl': '碗', 'cake': '蛋糕', 'pizza': '披萨',
  'ice cream': '冰淇淋', 'lollipop': '棒棒糖', 'donut': '甜甜圈', 'cheese': '奶酪', 'bread': '面包', 'lemon': '柠檬', 'grapes': '葡萄', 'strawberry': '草莓',
  'pear': '梨', 'corn': '玉米', 'tomato': '番茄', 'pumpkin': '南瓜', 'cat': '猫', 'dog': '狗', 'bird': '鸟', 'duck': '鸭子', 'rabbit': '兔子', 'mouse': '老鼠',
  'pig': '猪', 'bee': '蜜蜂', 'butterfly': '蝴蝶', 'snail': '蜗牛', 'turtle': '乌龟', 'spider': '蜘蛛', 'ghost': '幽灵', 'robot': '机器人', 'snowflake': '雪花',
  'raindrop': '雨滴', 'fire': '火', 'mountain': '山', 'wave': '海浪', 'eye': '眼睛', 'hand': '手', 'foot': '脚', 'tooth': '牙齿', 'bone': '骨头', 'smile': '笑脸',
  'tent': '帐篷', 'kite': '风筝', 'anchor': '船锚', 'magnet': '磁铁', 'battery': '电池', 'plug': '插头', 'drum': '鼓', 'dice': '骰子',
  'snowman': '雪人', 'rocket': '火箭', 'guitar': '吉他', 'giraffe': '长颈鹿', 'hourglass': '沙漏', 'lighthouse': '灯塔', 'cactus': '仙人掌', 'octopus': '章鱼',
  'hot air balloon': '热气球', 'traffic light': '红绿灯', 'elephant': '大象', 'penguin': '企鹅', 'crab': '螃蟹', 'whale': '鲸鱼', 'shark': '鲨鱼', 'frog': '青蛙',
  'owl': '猫头鹰', 'bat': '蝙蝠', 'dinosaur': '恐龙', 'dragon': '龙', 'unicorn': '独角兽', 'horse': '马', 'cow': '奶牛', 'sheep': '绵羊', 'monkey': '猴子',
  'panda': '熊猫', 'fox': '狐狸', 'lion': '狮子', 'crocodile': '鳄鱼', 'jellyfish': '水母', 'starfish': '海星', 'seahorse': '海马', 'ladybird': '瓢虫',
  'scorpion': '蝎子', 'castle': '城堡', 'bridge': '桥', 'windmill': '风车', 'igloo': '冰屋', 'pyramid': '金字塔', 'train': '火车', 'car': '汽车', 'bus': '公交车',
  'bicycle': '自行车', 'aeroplane': '飞机', 'helicopter': '直升机', 'submarine': '潜水艇', 'sailing boat': '帆船', 'truck': '卡车', 'tractor': '拖拉机',
  'skateboard': '滑板', 'flying saucer': '飞碟', 'satellite': '卫星', 'telescope': '望远镜', 'camera': '相机', 'television': '电视', 'telephone': '电话',
  'headphones': '耳机', 'microphone': '话筒', 'piano': '钢琴', 'trumpet': '小号', 'violin': '小提琴', 'scissors': '剪刀', 'hammer': '锤子', 'saw': '锯子',
  'spanner': '扳手', 'axe': '斧头', 'shovel': '铲子', 'broom': '扫帚', 'bucket': '水桶', 'watering can': '洒水壶', 'paintbrush': '画笔', 'toothbrush': '牙刷',
  'comb': '梳子', 'backpack': '背包', 'suitcase': '行李箱', 'gift': '礼物', 'pine tree': '松树', 'scarecrow': '稻草人', 'campfire': '篝火', 'volcano': '火山',
  'island': '小岛', 'waterfall': '瀑布', 'tornado': '龙卷风', 'comet': '彗星', 'planet': '行星', 'sunrise': '日出', 'palm tree': '椰子树', 'sunflower': '向日葵',
  'pineapple': '菠萝', 'hamburger': '汉堡', 'hot dog': '热狗', 'chips': '薯条', 'sushi': '寿司', 'noodles': '面条', 'popcorn': '爆米花', 'teapot': '茶壶',
  'wine glass': '酒杯', 'medal': '奖牌', 'trophy': '奖杯', 'compass': '指南针', 'thermometer': '温度计', 'sword': '剑', 'bow and arrow': '弓箭',
  'treasure chest': '宝箱', 'mermaid': '美人鱼', 'angel': '天使',
  'fishing': '钓鱼', 'earthquake': '地震', 'echo': '回声', 'traffic jam': '堵车', 'Monday': '周一', 'insomnia': '失眠', 'hiccups': '打嗝', 'sneeze': '打喷嚏',
  'yawn': '打哈欠', 'dizzy': '头晕', 'jealous': '吃醋', 'homesick': '想家', 'hungry': '饿', 'thirsty': '口渴', 'sleepwalking': '梦游', 'daydream': '白日梦',
  'deadline': '截止日期', 'overtime': '加班', 'weekend': '周末', 'holiday': '放假', 'wedding': '婚礼', 'graduation': '毕业', 'goodbye': '告别', 'surprise': '惊喜',
  'secret': '秘密', 'silence': '安静', 'gravity': '重力', 'magic': '魔法', 'luck': '运气', 'speed': '速度', 'wind': '风', 'shadow': '影子', 'reflection': '倒影',
  'nightmare': '噩梦', 'memory': '回忆', 'password': '密码', 'low battery': '电量不足', 'selfie': '自拍', 'queue': '排队', 'diet': '减肥', 'hangover': '宿醉',
  'sunburn': '晒伤', 'snoring': '打呼噜', 'tickle': '挠痒痒', 'hide and seek': '捉迷藏', 'tug of war': '拔河', 'karaoke': '卡拉OK', 'moving house': '搬家',
  'haircut': '理发', 'stuck in a lift': '困在电梯里',
  'jumping': '跳', 'blinking': '眨眼', 'raining': '下雨', 'heartbeat': '心跳', 'waving': '挥手', 'running': '跑步', 'walking': '走路', 'flying bird': '鸟在飞',
  'swimming fish': '鱼在游', 'dancing': '跳舞', 'clapping': '鼓掌', 'winking': '抛媚眼', 'nodding': '点头', 'bouncing ball': '弹跳的球', 'spinning top': '陀螺',
  'growing flower': '花在长大', 'melting ice': '冰在融化', 'explosion': '爆炸', 'opening door': '开门', 'rising sun': '太阳升起', 'wagging tail': '摇尾巴',
  'chewing': '嚼东西', 'kicking a ball': '踢球', 'swing': '荡秋千', 'climbing stairs': '爬楼梯', 'diving': '跳水', 'snowing': '下雪', 'flashing light': '闪灯',
  'breathing': '呼吸', 'ticking clock': '钟在走', 'flickering candle': '烛光摇曳', 'traffic light changing': '红绿灯变灯', 'pouring water': '倒水',
  'hatching egg': '小鸡破壳', 'opening umbrella': '撑伞', 'rocket launch': '火箭发射', 'shooting star': '流星', 'falling leaf': '落叶', 'skipping rope': '跳绳',
  'weightlifting': '举重', 'sneezing': '打喷嚏的人', 'laughing': '大笑', 'crying': '哭', 'dozing off': '打瞌睡', 'waking up': '醒来', 'hammering': '钉钉子',
  'sawing': '锯木头', 'catching a fish': '钓到鱼', 'popping balloon': '气球爆了', 'blowing bubbles': '吹泡泡', 'see-saw': '跷跷板',
  'fireworks': '烟花', 'rain': '雨', 'northern lights': '极光', 'galaxy': '银河', 'black hole': '黑洞', 'digital rain': '数字雨', 'ripples': '涟漪',
  'lava lamp': '熔岩灯', 'swarm of bees': '蜂群', 'whirlpool': '漩涡', 'ball pit': '海洋球池', 'sunshine': '阳光', 'soap bubbles': '肥皂泡',
  'plasma ball': '等离子球', 'spaceships': '飞船', 'meteor strike': '陨石撞击', 'eyes in the dark': '黑暗里的眼睛', 'DNA': 'DNA', 'sunset': '日落',
  'thunderstorm': '雷雨', 'storm at sea': '海上风暴', 'deep sea': '深海', 'forest': '森林', 'desert': '沙漠', 'outer space': '太空', 'neon sign': '霓虹灯',
  'stage lights': '舞台灯光', 'police car': '警车', 'disco': '迪厅', 'hot pot': '火锅', 'candlelight dinner': '烛光晚餐', 'rush hour': '晚高峰',
  'spring': '春天', 'summer': '夏天', 'autumn': '秋天', 'winter': '冬天', 'cold': '冷', 'heat': '热', 'calm': '平静', 'anger': '愤怒', 'joy': '开心',
  'fear': '害怕', 'love': '爱', 'boredom': '无聊', 'hurry': '着急', 'jealousy': '嫉妒', 'laughter': '笑声', 'a headache': '头疼', 'a dream': '梦',
  'a party': '派对', 'a lullaby': '摇篮曲', 'falling asleep': '睡着', 'Monday morning': '周一早上', 'first day of school': '开学第一天',
  'the internet': '互联网', 'the end of the world': '世界末日',
});

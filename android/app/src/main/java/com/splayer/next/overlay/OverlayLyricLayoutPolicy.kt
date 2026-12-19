package com.splayer.next.overlay

/**
 * 竖排歌词固定字号与列高策略
 */
internal object OverlayLyricLayoutPolicy {
    /** 未设置列高上限时保留的屏幕高度比例，避免整列被系统屏幕裁掉 */
    private const val FALLBACK_HEIGHT_PERCENT = 84

    /** 竖排翻译列相对用户原文字号的缩放 */
    private const val TRANSLATION_FONT_SCALE = 0.62f

    /** 一列歌词的字符与字号，字号始终沿用用户设置 */
    data class Column(val chars: List<Char>, val fontSizeSp: Float)

    /**
     * 生成竖排一列的排版输入
     * @param text - 歌词原文
     * @param configuredFontSizeSp - 用户设置的字号，单位 sp
     * @returns 去空白后的字符序列与固定字号
     */
    fun column(text: String, configuredFontSizeSp: Float): Column = Column(
        text.trim().filterNot { it.isWhitespace() || it == '\u3000' }.toList(),
        configuredFontSizeSp,
    )

    /**
     * 生成竖排翻译列的排版输入
     * @param translation - 翻译文本
     * @param configuredFontSizeSp - 用户设置的歌词字号，单位 sp
     * @returns 去空白后的翻译字符序列与缩小后的字号
     */
    fun translationColumn(translation: String, configuredFontSizeSp: Float): Column =
        column(translation, configuredFontSizeSp * TRANSLATION_FONT_SCALE)

    /**
     * 计算竖排列的可视高度，长句超出时由滚动显示完整内容
     * @param configuredCapPx - 用户设置的列高上限，单位 px，0 表示未设置
     * @param screenHeightPx - 当前屏幕高度，单位 px
     * @returns 列的最大高度，单位 px
     */
    fun viewportPx(configuredCapPx: Int, screenHeightPx: Int): Int {
        if (configuredCapPx > 0) return configuredCapPx
        if (screenHeightPx <= 0) return 0
        return screenHeightPx * FALLBACK_HEIGHT_PERCENT / 100
    }
}

/** 样式快照变化对歌词窗口的影响范围 */
internal enum class OverlayStyleUpdate {
    /** 没有任何字段变化 */
    NONE,

    /** 只有锁定状态变化，只需切换触摸穿透与窗口透明度 */
    TOUCH_ONLY,

    /** 排版或外观变化，需要完整重绘 */
    FULL,
}

/**
 * 判断两份样式快照之间需要执行哪一级更新
 * @param previous - 当前已应用的样式
 * @param next - 新下发的样式
 * @returns 无变化、仅触摸状态变化或需要完整重绘
 */
internal fun classifyOverlayStyleUpdate(previous: OverlayStyle, next: OverlayStyle): OverlayStyleUpdate =
    when {
        previous == next -> OverlayStyleUpdate.NONE
        previous.copy(locked = next.locked) == next -> OverlayStyleUpdate.TOUCH_ONLY
        else -> OverlayStyleUpdate.FULL
    }

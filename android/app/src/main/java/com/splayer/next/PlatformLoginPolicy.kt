package com.splayer.next

/**
 * 判断官方网页登录是否已经拿到可用的平台凭据
 *
 * 匿名访问也会写入统计与临时 cookie，因此只检查各平台账号接口真正需要的名值
 */
object PlatformLoginPolicy {
    /**
     * 解析 CookieManager 返回的名值对
     * @param raw - 分号分隔的 cookie 串
     * @returns 名值字典，后面的同名值覆盖前面的值
     */
    fun parseCookies(raw: String): Map<String, String> {
        val result = linkedMapOf<String, String>()
        raw.split(';').forEach { item ->
            val pair = item.trim()
            val separator = pair.indexOf('=')
            if (separator <= 0) return@forEach
            val name = pair.substring(0, separator).trim()
            val value = pair.substring(separator + 1).trim().trim('"')
            if (name.isNotEmpty() && value.isNotEmpty()) result[name] = value
        }
        return result
    }

    /**
     * 从候选名中读取首个非空 cookie
     * @param cookies - 已解析 cookie
     * @param names - 兼容的 cookie 名
     * @returns 首个非空值，缺省为空串
     */
    private fun first(cookies: Map<String, String>, vararg names: String): String =
        names.firstNotNullOfOrNull { cookies[it]?.takeIf(String::isNotEmpty) }.orEmpty()

    /**
     * 判断字符串是否为正整数账号标识
     * @param value - 候选账号标识
     * @returns 是否为大于零的纯数字
     */
    private fun isPositiveNumber(value: String): Boolean =
        value.isNotEmpty() && value.all(Char::isDigit) && value.any { it != '0' }

    /**
     * 核对官方网页写下的凭据是否满足当前平台登录要求
     *
     * 规则与服务端验票前的凭据校验保持一致，避免只拿到匿名 cookie 就提前关闭网页
     * @param platform - 平台标识
     * @param raw - 目标平台官方域下的 cookie 串
     * @returns 是否已具备完整登录凭据
     */
    fun hasCredential(platform: String, raw: String): Boolean {
        val cookies = parseCookies(raw)
        return when (platform) {
            "netease" -> !first(cookies, "MUSIC_U").isEmpty()
            "qqmusic" -> {
                val uin = first(cookies, "uin", "p_uin", "wxuin", "luin").removePrefix("o")
                isPositiveNumber(uin) &&
                    first(
                        cookies,
                        "qm_keyst",
                        "qqmusic_key",
                        "qqmusic_key_hq",
                        "p_skey",
                        "skey",
                        "pskey",
                    ).isNotEmpty()
            }
            "kugou" -> {
                first(cookies, "token", "t", "KuGouToken", "kugou_token").isNotEmpty() &&
                    isPositiveNumber(first(cookies, "userid", "userId", "uid"))
            }
            "kuwo" -> {
                isPositiveNumber(first(cookies, "userid")) &&
                    first(cookies, "sid", "websid").isNotEmpty()
            }
            "migu" -> first(cookies, "pacmtoken").isNotEmpty()
            else -> false
        }
    }
}

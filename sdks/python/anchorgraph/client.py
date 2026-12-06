"""Zero-dependency Python client for AnchorGraph permanent graph memory."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Optional, Tuple


class AnchorGraphClient:
    """Thin HTTP client for AnchorGraph REST & MCP permanent memory servers."""

    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        project_id: str = "proj_checkout_ledger",
        api_token: Optional[str] = None,
        default_user_id: str = "org-shared",
        default_agent_name: str = "Python SDK",
        timeout: int = 30,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.project_id = project_id
        self.api_token = api_token
        self.default_user_id = default_user_id
        self.default_agent_name = default_agent_name
        self.timeout = timeout

    def _request(self, path: str, method: str = "GET", payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        headers = {"Content-Type": "application/json"}
        if self.api_token:
            headers["Authorization"] = f"Bearer {self.api_token}"

        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)

        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"AnchorGraph HTTP {exc.code}: {err_body}") from exc

    def assemble_context(
        self,
        query: str,
        user_id: Optional[str] = None,
        include_shared: bool = True,
        include_superseded: bool = False,
        token_budget: int = 800,
        synthesize: bool = False,
    ) -> Dict[str, Any]:
        """Assemble a strict token-budgeted context packet via Hybrid FTS5 + Vector + 1-Hop Graph retrieval."""
        pid = urllib.parse.quote(self.project_id, safe="")
        return self._request(
            f"/api/projects/{pid}/assemble",
            method="POST",
            payload={
                "query": query,
                "userId": user_id or self.default_user_id,
                "includeShared": include_shared,
                "includeSuperseded": include_superseded,
                "tokenBudget": token_budget,
                "synthesize": synthesize,
            },
        )

    def remember(
        self,
        command_or_prompt: str,
        raw_output: str,
        user_id: Optional[str] = None,
        agent_name: Optional[str] = None,
        session_id: Optional[str] = None,
        kind: str = "agent_result",
        skip_ai: bool = False,
    ) -> Dict[str, Any]:
        """Compile a confirmed interaction into permanent graph nodes and supersede stale facts."""
        pid = urllib.parse.quote(self.project_id, safe="")
        body: Dict[str, Any] = {
            "agentName": agent_name or self.default_agent_name,
            "userId": user_id or self.default_user_id,
            "kind": kind,
            "commandOrPrompt": command_or_prompt,
            "rawOutput": raw_output,
            "skipAi": skip_ai,
        }
        if session_id:
            body["sessionId"] = session_id
        return self._request(f"/api/projects/{pid}/interactions", method="POST", payload=body)

    def get_onboarding_brief(
        self,
        target_agent: Optional[str] = None,
        user_id: Optional[str] = None,
        focus_area: str = "",
        include_shared: bool = True,
    ) -> Dict[str, Any]:
        """Generate a compact current-facts-only handoff brief for an incoming agent."""
        pid = urllib.parse.quote(self.project_id, safe="")
        return self._request(
            f"/api/projects/{pid}/brief",
            method="POST",
            payload={
                "targetAgent": target_agent or self.default_agent_name,
                "userId": user_id or self.default_user_id,
                "includeShared": include_shared,
                "focusArea": focus_area,
            },
        )

    def add_node(
        self,
        node_type: str,
        label: str,
        summary: str,
        details: str = "",
        file_path: Optional[str] = None,
        user_id: Optional[str] = None,
        pinned: bool = False,
    ) -> Dict[str, Any]:
        """Directly create an identity-scoped node in the knowledge graph."""
        pid = urllib.parse.quote(self.project_id, safe="")
        return self._request(
            f"/api/projects/{pid}/nodes",
            method="POST",
            payload={
                "type": node_type,
                "label": label,
                "summary": summary,
                "details": details,
                "filePath": file_path,
                "userId": user_id or self.default_user_id,
                "agentSource": self.default_agent_name,
                "pinned": pinned,
            },
        )

    def supersede_memory(self, old_node_id: str, new_node_id: str, reason: str) -> Dict[str, Any]:
        """Mark an outdated memory node superseded by a newer current node."""
        pid = urllib.parse.quote(self.project_id, safe="")
        nid = urllib.parse.quote(old_node_id, safe="")
        return self._request(
            f"/api/projects/{pid}/nodes/{nid}/supersede",
            method="POST",
            payload={"newNodeId": new_node_id, "reason": reason},
        )


def create_langgraph_nodes(
    client: AnchorGraphClient,
    token_budget: int = 800,
) -> Tuple[Callable[[Dict[str, Any]], Dict[str, Any]], Callable[[Dict[str, Any]], Dict[str, Any]]]:
    """Return (load_memory_node, save_memory_node) callables ready for a LangGraph StateGraph."""

    def load_memory_node(state: Dict[str, Any]) -> Dict[str, Any]:
        res = client.assemble_context(
            query=str(state.get("task", "")),
            user_id=state.get("user_id"),
            token_budget=token_budget,
        )
        return {
            "memory_packet": res.get("promptPacket", ""),
            "token_metrics": res.get("metrics", {}),
        }

    def save_memory_node(state: Dict[str, Any]) -> Dict[str, Any]:
        client.remember(
            command_or_prompt=str(state.get("task", "")),
            raw_output=str(state.get("final_output", "")),
            user_id=state.get("user_id"),
            agent_name="LangGraph",
        )
        return state

    return load_memory_node, save_memory_node


def crewai_mcp_server_params(
    base_url: str,
    project_id: str,
    user_id: str = "org-shared",
    api_token: Optional[str] = None,
) -> Dict[str, Any]:
    """Build server_params dictionary for CrewAI's native MCPServerAdapter."""
    pid = urllib.parse.quote(project_id, safe="")
    headers = {
        "X-MCP-Client": "crewai",
        "X-AnchorGraph-User": user_id,
    }
    if api_token:
        headers["Authorization"] = f"Bearer {api_token}"
    return {
        "url": f"{base_url.rstrip('/')}/mcp?projectId={pid}",
        "transport": "streamable-http",
        "headers": headers,
    }
